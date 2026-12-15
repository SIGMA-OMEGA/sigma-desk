export async function readCliDetection() {
  const request = window.piDesktop?.checkCliEngines?.();
  if (!request) throw new Error('无法连接本机检测服务。');
  let timer = 0;
  try {
    const result = await Promise.race([
      request,
      new Promise<never>((_, reject) => {
        timer = window.setTimeout(() => reject(new Error('检测超时，请重试。')), 20_000);
      }),
    ]);
    if (!Array.isArray(result?.engines)) throw new Error('未收到检测结果，请重试。');
    return result;
  } finally {
    window.clearTimeout(timer);
  }
}
