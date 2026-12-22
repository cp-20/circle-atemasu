// 動きをコマ撮りする。実時間で録画し、変わったコマだけを受けとる。
/** action を実行してから ms の間を録画し、[経過ミリ秒, 画像 (jpeg)] を返す。 */
export async function film(page, action, ms) {
  const cdp = await page.context().newCDPSession(page);
  const shots = [];
  let start = 0;
  cdp.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
    shots.push([metadata.timestamp * 1000 - start, Buffer.from(data, 'base64')]);
    cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
  });
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 80, everyNthFrame: 1 });
  start = Date.now();
  await action();
  await page.waitForTimeout(ms);
  await cdp.send('Page.stopScreencast');
  return shots.filter(([t]) => t >= 0).map(([t, image]) => [Math.round(t), image]);
}
