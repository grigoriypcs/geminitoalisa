
const GEMINI = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
const GPT = "openai/gpt-oss-20b";

const MENU = "Какую нейросеть будем использовать: Джемини или Джи Пи Ти?";

function reply(text, model = null, history = [], end = false) {
  // Алиса ограничивает размер состояния сессии.
  while (Buffer.byteLength(JSON.stringify({ model, history })) > 950) {
    history = history.slice(2);
  }

  return Response.json({
    version: "1.0",
    response: {
      text: text.slice(0, 1000),
      end_session: end
    },
    session_state: { model, history }
  });
}

async function askAI(model, history, question) {
  const prompt = `
Ты голосовой ИИ-помощник Яндекс Станции.
Сегодня ${new Date().toISOString().slice(0, 10)}.
Отвечай на русском языке.
Говори естественно, кратко и понятно.
Учитывай историю разговора.
Не используй Markdown и таблицы.
Не выдумывай информацию.
Если нужны актуальные данные, сообщи,
что поиск в интернете пока не подключен.
`;

  const messages = [
    ...history,
    { role: "user", content: question }
  ];

  let url;
  let headers;
  let payload;

  if (model === "gemini") {
    url = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI}:generateContent`;

    headers = {
      "Content-Type": "application/json",
      "x-goog-api-key": process.env.GEMINI_API_KEY
    };

    payload = {
      systemInstruction: {
        parts: [{ text: prompt }]
      },
      contents: messages.map(m => ({
        role: m.role === "assistant" ? "model" : "user",
        parts: [{ text: m.content }]
      })),
      generationConfig: {
        temperature: 0.5,
        maxOutputTokens: 700
      }
    };
  } else {
    url = "https://api.groq.com/openai/v1/chat/completions";

    headers = {
      "Content-Type": "application/json",
      Authorization: `Bearer ${process.env.GROQ_API_KEY}`
    };

    payload = {
      model: GPT,
      messages: [
        { role: "system", content: prompt },
        ...messages
      ],
      reasoning_effort: "low",
      include_reasoning: false,
      max_completion_tokens: 700,
      temperature: 0.5
    };
  }

  const result = await fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(3200)
  });

  const data = await result.json();

  if (!result.ok) {
    console.error(model, result.status, JSON.stringify(data.error));

    throw new Error(`API ${result.status}`);
  }

  const answer = model === "gemini"
    ? data.candidates?.[0]?.content?.parts
        ?.filter(p => !p.thought)
        ?.map(p => p.text || "")
        ?.join("")
    : data.choices?.[0]?.message?.content;

  if (!answer?.trim()) {
    throw new Error("Пустой ответ");
  }

  return answer.trim().slice(0, 1000);
}

export default {
  async fetch(request) {
    if (request.method === "GET") {
      return Response.json({
        status: "online",
        gemini: GEMINI,
        gpt: GPT,
        gemini_configured: Boolean(process.env.GEMINI_API_KEY),
        gpt_configured: Boolean(process.env.GROQ_API_KEY)
      });
    }

    const url = new URL(request.url);

    if (
      !process.env.SKILL_TOKEN ||
      url.searchParams.get("token") !== process.env.SKILL_TOKEN
    ) {
      return new Response("Forbidden", { status: 403 });
    }

    let model = null;
    let history = [];

    try {
      const body = await request.json();

      const question = (body.request?.command || "").trim();
      const command = question.toLowerCase()
        .replace(/[.,!?-]/g, "")
        .replace(/\s+/g, " ")
        .trim();

      model = body.state?.session?.model || null;
      history = body.state?.session?.history || [];

      if (body.session?.new) {
        return reply("Привет! " + MENU);
      }

      if (/^(выход|выйти|пока|стоп|до свидания)$/.test(command)) {
        return reply("До встречи!", null, [], true);
      }

      if (/^(меню|сменить модель|выбрать модель|другая модель|сменить нейросеть|переключить модель)$/.test(command)) {
        return reply(MENU);
      }

      const geminiChoice =
        /^(?:(?:выбираю|выбери|включи|переключись на|давай)\s+)?(?:gemini|джемини|джеминай|джимини|гемини|джемин[ий])$/.test(command);

      const gptChoice =
        /^(?:(?:выбираю|выбери|включи|переключись на|давай)\s+)?(?:чат\s*)?(?:gpt|гпт|джи\s*пи\s*ти|джипити|джипти|джи\s*пити)$/.test(command);

      if (geminiChoice || (!model && /^(один|1|первый|первую)$/.test(command))) {
        return reply(
          "Выбран Джемини. Задавай свой вопрос!",
          "gemini"
        );
      }

      if (gptChoice || (!model && /^(два|2|второй|вторую)$/.test(command))) {
        return reply(
          "Выбран Джи Пи Ти. Задавай свой вопрос!",
          "gpt"
        );
      }

      if (!model || !["gemini", "gpt"].includes(model)) {
        return reply(MENU);
      }

      if (!question) {
        return reply("Я слушаю. Задавай вопрос.", model, history);
      }

      const key = model === "gemini"
        ? process.env.GEMINI_API_KEY
        : process.env.GROQ_API_KEY;

      if (!key) {
        return reply(
          "API ключ этой модели не настроен. Выбери другую модель. " + MENU
        );
      }

      const answer = await askAI(model, history, question);

      const updatedHistory = [
        ...history,
        { role: "user", content: question.slice(0, 100) },
        { role: "assistant", content: answer.slice(0, 180) }
      ].slice(-4);

      return reply(answer, model, updatedHistory);

    } catch (error) {
      console.error("Request error:", error.message);

      if (error.message.includes("API 429")) {
        return reply(
          "Эта нейросеть сейчас недоступна из-за ограничений квоты. " + MENU
        );
      }

      if (error.message.includes("API 404")) {
        return reply(
          "Эта модель недоступна. " + MENU
        );
      }

      return reply(
        "Не удалось получить ответ. " +
        "Повтори вопрос или скажи: сменить модель.",
        model,
        history
      );
    }
  }
};
