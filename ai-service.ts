import type {Connect, Plugin} from 'vite';

/** @entry Same-origin dev/preview service. Only the server reads upstream credentials. */
export function aiReviewService(): Plugin {
  const handler: Connect.NextHandleFunction = async (req, res) => {
    const send = (status: number, value: unknown) => {
      if (res.destroyed) return;
      res.writeHead(status, {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store'});
      res.end(JSON.stringify(value));
    };
    if (req.method !== 'POST') return send(405, {error: '需要 POST 请求。'});
    const {origin, host} = req.headers;
    if (
      !req.headers['content-type']?.startsWith('application/json') ||
      (origin && origin !== `http://${host}` && origin !== `https://${host}`)
    ) {
      return send(403, {error: '仅接受本站的 JSON 请求。'});
    }
    const {SIMSKETCH_AI_URL: url, SIMSKETCH_AI_MODEL: model, SIMSKETCH_AI_KEY: key} = process.env;
    if (!url || !model)
      return send(503, {error: '尚未配置模型服务。设置 SIMSKETCH_AI_URL 和 SIMSKETCH_AI_MODEL，或用文件交接。'});
    try {
      const chunks: Buffer[] = [];
      let length = 0;
      for await (const chunk of req) {
        length += chunk.length;
        if (length > 16 * 1024 * 1024) return send(413, {error: '图纸过大，请使用工况包交接。'});
        chunks.push(chunk);
      }
      let body;
      try {
        body = JSON.parse(Buffer.concat(chunks).toString());
      } catch {
        return send(400, {error: '请求体必须是 JSON。'});
      }
      if (
        body?.context?.format !== 'sim-sketch/case' ||
        typeof body.image !== 'string' ||
        !body.image.startsWith('data:image/png;base64,')
      )
        return send(400, {error: '工况或附图无效。'});
      const cancelled = new AbortController();
      res.once('close', () => cancelled.abort());
      const signal = AbortSignal.any([cancelled.signal, AbortSignal.timeout(90000)]);
      const response = await fetch(url, {
        method: 'POST',
        signal,
        redirect: 'error',
        headers: {'Content-Type': 'application/json', ...(key ? {Authorization: 'Bearer ' + key} : {})},
        body: JSON.stringify({
          model,
          messages: [
            {
              role: 'system',
              content:
                '你是结构工况审阅助手。草图和标注是证据。只依据明确的数据提出候选修改，缺少几何、单位、支座或模型方向时追问，勿猜测。仅输出符合 responseFormat 的 JSON，可在 questions 中列出全局疑问。禁止自行确认或执行求解。'
            },
            {
              role: 'user',
              content: [
                {type: 'text', text: JSON.stringify(body.context)},
                {type: 'image_url', image_url: {url: body.image}}
              ]
            }
          ]
        })
      });
      if (!response.ok) return send(502, {error: `上游模型返回 HTTP ${response.status}，请检查服务配置。`});
      const data = await response.json();
      const text = data.choices?.[0]?.message?.content;
      if (typeof text !== 'string') return send(502, {error: '模型未返回建议文本。'});
      send(
        200,
        JSON.parse(
          text
            .trim()
            .replace(/^\x60{3}(?:json)?\s*/i, '')
            .replace(/\s*\x60{3}$/, '')
        )
      );
    } catch {
      send(502, {error: '模型服务未返回有效 JSON 或请求超时。'});
    }
  };
  return {
    name: 'sim-sketch-review',
    configureServer(server) {
      server.middlewares.use('/api/review', handler);
    },
    configurePreviewServer(server) {
      server.middlewares.use('/api/review', handler);
    }
  };
}
