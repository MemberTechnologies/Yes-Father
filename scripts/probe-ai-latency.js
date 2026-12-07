/* Latency probe for the assistant: prints time-to-first-token and the total
   time, then the beginning of the answer (streaming) or the JSON reply.
   Usage: node scripts/probe-ai-latency.js [url] [question] [--json] */
const args = process.argv.slice(2).filter((arg) => !arg.startsWith('--'));
const asJson = process.argv.includes('--json');
const url = args[0] || 'http://127.0.0.1:3200/api/ai/chat';
const question = args[1] || 'What is in the 2027-2031 manifesto?';

(async () => {
  const started = Date.now();
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: asJson ? 'application/json' : 'text/event-stream' },
    body: JSON.stringify({ message: question, history: [] }),
  });
  console.log('status:', res.status, '| content-type:', res.headers.get('content-type'), '| headers after', Date.now() - started, 'ms');
  if (asJson || !res.body) {
    const data = await res.json().catch(() => null);
    console.log('TOTAL', Date.now() - started, 'ms');
    console.log('--- reply ---');
    console.log(data && (data.reply || data.error));
    return;
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let firstTokenAt = null;
  let raw = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    raw += decoder.decode(value, { stream: true });
    if (firstTokenAt === null && /"delta"\s*:/.test(raw)) {
      firstTokenAt = Date.now() - started;
      console.log('FIRST TOKEN at', firstTokenAt, 'ms');
    }
  }
  console.log('TOTAL', Date.now() - started, 'ms');
  const text = raw
    .split('\n')
    .filter((line) => line.startsWith('data: ') && line !== 'data: [DONE]')
    .map((line) => { try { return JSON.parse(line.slice(6)); } catch (_) { return null; } })
    .filter(Boolean)
    .map((event) => event.delta || (event.done ? `\n[done ${event.provider}/${event.model}]` : event.error || ''))
    .join('');
  console.log('--- reply ---');
  console.log(text.slice(0, 700));
})().catch((err) => { console.error('probe failed:', err.message); process.exit(1); });
