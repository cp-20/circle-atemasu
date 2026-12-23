// 打ちこまれた名前と、収録しているサークルの結びつけ。
import test from 'node:test';
import assert from 'node:assert/strict';
import { CIRCLES, NEAR } from '../data/index.js';
import { fold, makeFinder, nameKeys, proposalName } from '../public/names.js';

const find = makeFinder(CIRCLES, NEAR);
const found = (text) => find(text) && { ids: find(text).ids.map((i) => CIRCLES[i].id), same: find(text).same };

test('収録しているサークルは、名前でも別の呼び名でも見つかる', () => {
  CIRCLES.forEach((c, i) => {
    for (const name of [c.name, ...(c.aliases ?? [])]) assert.deepEqual(find(name), { ids: [i], same: true }, name);
  });
});

test('大学での呼び方のちがいをそろえる', () => {
  for (const [text, id] of [
    ['テニサー', 'tennis'], ['硬式テニス部', 'tennis'], ['ﾃﾆｽ', 'tennis'], ['てにすさーくる', 'tennis'], ['フットサルサークルに入ってました', 'futsal'],
    ['軽音', 'keion'], ['軽音楽部', 'keion'], ['落研', 'rakugo'], ['アカペラ', 'acappella'], ['イベサー', 'event'], ['学祭実行委員', 'gakusai'],
    ['劍道部', 'kendo'], ['鉄研', 'tetsudo'], ['帰宅部', 'none'], ['ワンゲル', 'tozan'], ['広研', 'kohoken'], ['体育会ラグビー部', 'rugby'],
  ]) assert.deepEqual(found(text), { ids: [id], same: true }, text);
});

test('前に付いた大学や学部の名前は、サークルの種類と取りちがえない', () => {
  for (const [text, id] of [
    ['医学部バドミントン部', 'badminton'], ['架空大学体育会相撲部', 'sumo'], ['架空大学医学部水泳部', 'suiei'], ['教育学部軽音楽部', 'keion'],
    ['薬学部 剣道部', 'kendo'], ['架空大学大学祭実行委員会', 'gakusai'], ['医学部', 'iryo'],
  ]) assert.deepEqual(found(text), { ids: [id], same: true }, text);
});

test('収録していない名前は、近いサークルを候補にする', () => {
  const ball = found('フットゴルフ部');
  assert.equal(ball.same, false);
  assert.ok(ball.ids.includes('golf'));
  assert.equal(find('ペン回し'), null);
  assert.equal(find(''), null);
});

test('公開の候補にするのは、活動の名前に見える物だけ', () => {
  for (const [text, name] of [['紙飛行機研究会', '紙飛行機サークル'], ['けん玉', 'けん玉サークル'], ['スイカ割り同好会', 'スイカ割りサークル'], ['ドミノ', 'ドミノサークル']]) {
    assert.equal(proposalName(text), name);
  }
  for (const text of ['架空大学落語会', '山田太郎', '佐藤', '太郎くん', '@example', 'https://example.com', '電話番号', 'バカサークル', 'ヤリサー', 'あ', 'あああああ', '株式会社架空', '私は落語が好きでした、よ']) {
    assert.equal(proposalName(text), '', text);
  }
});

test('名前をそろえる手順は、何度かけても同じ', () => {
  for (const c of CIRCLES) for (const key of nameKeys(c)) {
    assert.ok(key);
    assert.equal(fold(key), key);
  }
});
