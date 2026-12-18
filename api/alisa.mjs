
const MODEL = process.env.GEMINI_MODEL || "gemini-2.5-flash-lite";

function reply(text, history = [], end = false) {
  return Response.json({
    version: "1.0",
    response: {
      text: text.slice(0, 1000),
      end_session: end
    },
    session_state: { history }
  });
}

export default {
  async fetch(request) {
    if (request.method === "GET") {
      return Response.json({
        status: "online",
        model: MODEL,
        configured: Boolean(process.env.GEMINI_API_KEY)
      });
    }

    const url = new URL(request.url);

    if (
      !process.env.SKILL_TOKEN ||
      url.searchParams.get("token") !== process.env.SKILL_TOKEN
    ) {
      return new Response("Forbidden", { status: 403 });
    }

    try {
      const body = await request.json();

      const question = (
        body.request?.command || ""
      ).trim();

      const history = (
        body.state?.session?.history || []
      ).slice(-6);

      if (!question) {
        return reply(
          "Привет! Я Gemini. Можешь задать мне любой вопрос."
        );
      }

      if (/^(выход|выйти|пока|стоп)$/i.test(question)) {
        return reply("До встречи!", [], true);
      }

      const contents = [
        ...history,
        {
          role: "user",
          parts: [{ text: question }]
        }
      ];

      const started = Date.now();

      const result = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": process.env.GEMINI_API_KEY
          },
          signal: AbortSignal.timeout(3200),
          body: JSON.stringify({
            systemInstruction: {
              parts: [{
                text: `
Ты Gemini, голосовой помощник Яндекс Станции.
Отвечай на русском языке естественно и кратко.
Сегодня ${new Date().toISOString().slice(0, 10)}.
Для актуальных новостей, погоды, цен, событий
и изменяющихся фактов используй Google Search.
Если пользователь просит найти информацию,
обязательно постарайся выполнить поиск.
Не утверждай, что искал, если поиска не было.
Не выдумывай факты и источники.
Учитывай историю разговора.
Не используй Markdown, таблицы и длинные ссылки.
Отвечай преимущественно в 2-4 предложениях.
                `
              }]
            },
            contents,
            // tools: [{ google_search: {} }],
            generationConfig: {
              temperature: 0.4,
              maxOutputTokens: 350,
              ...(MODEL.startsWith("gemini-2.5")
                ? { thinkingConfig: { thinkingBudget: 0 } }
                : {})
            }
          })
        }
      );

      const data = await result.json();

      if (!result.ok) {
        console.error("Gemini status:", result.status);

        return reply(
          `Ошибка Gemini API: ${result.status}.`,
          history
        );
      }

      const candidate = data.candidates?.[0];

      const answer = candidate?.content?.parts
        ?.filter(p => !p.thought)
        ?.map(p => p.text || "")
        ?.join("")
        ?.trim();

      if (!answer) {
        return reply(
          "Не удалось получить ответ. Попробуй другой вопрос.",
          history
        );
      }

      console.log(JSON.stringify({
        latency: Date.now() - started,
        searched: Boolean(
          candidate.groundingMetadata?.webSearchQueries?.length
        )
      }));

      const updatedHistory = [
        ...contents,
        {
          role: "model",
          parts: [{ text: answer.slice(0, 1000) }]
        }
      ].slice(-6);

      return reply(answer, updatedHistory);

    } catch (error) {
      console.error("Gemini error:", JSON.stringify(data.error));

      return reply(
        "Не успел получить ответ. Попробуй задать вопрос ещё раз."
      );
    }
  }
};
