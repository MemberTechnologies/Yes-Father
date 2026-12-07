/* Counts the URLs in an assistant reply: run it after a chat probe to confirm
   the link budget is respected. */
const url = process.argv[2] || 'http://127.0.0.1:3210/api/ai/chat';
const question = process.argv[3] || 'Where can I read about the manifesto, the scorecard and the campaign news?';

(async () => {
  const started = Date.now();
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
    body: JSON.stringify({ message: question, history: [] }),
  });
  let raw = '';
  if (res.body) {
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      raw += decoder.decode(value, { stream: true });
    }
  } else {
    raw = await res.text();
  }
  const text = raw
    .split('\n')
    .filter((line) => line.startsWith('data: ') && line !== 'data: [DONE]')
    .map((line) => { try { return JSON.parse(line.slice(6)); } catch (_) { return null; } })
    .filter(Boolean)
    .map((event) => event.delta || (event.done ? `\n[done ${event.provider}/${event.model}]` : event.error || ''))
    .join('');
  const reply = text || raw;
  const links = reply.match(/https?:\/\/[^\s<>)\]]+/g) || [];
  console.log('TOTAL', Date.now() - started, 'ms');
  console.log('LINKS', links.length, links.slice(0, 8));
  console.log('--- reply ---');
  console.log(reply.slice(0, 900));
})().catch((err) => { console.error('probe failed:', err.message); process.exit(1); });
