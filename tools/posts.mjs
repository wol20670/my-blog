/*
 * 사이트에 나와야 하는 글 목록을 _posts 원문에서 계산한다. Jekyll 결과물을 보지 않으므로 결과물을 검사하는 기준으로 쓸 수 있다.
 * Jekyll 과 같은 조건을 따른다: published: false 와 아직 오지 않은 날짜의 글은 빼고, 초안(_drafts)은 _posts 밖이라 세지 않는다.
 * hidden 글은 주소는 있지만 홈 목록에는 나오지 않는다(_layouts/home.html).
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const NAME = /^(\d{4}-\d{2}-\d{2})-(.+)\.(?:md|markdown)$/

/** "2026-12-30 11:20:00 +0900" 같은 날짜. 시간대가 없으면 _config.yml 의 Asia/Seoul 로 본다 */
function when(text) {
  const [, day, time = '00:00:00', zone = '+0900'] = /^(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}:\d{2}(?::\d{2})?))?\s*(Z|[+-]\d{2}:?\d{2})?/.exec(text) ?? []
  return day ? new Date(`${day}T${time}${zone.replace(/^([+-]\d{2})(\d{2})$/, '$1:$2')}`) : new Date(NaN)
}

/** 파일 하나. 나오지 않는 글이면 null */
export function readPost(file, source, now = new Date()) {
  const name = NAME.exec(file)
  const head = /^---\s*\r?\n([\s\S]*?)\r?\n---\s*(?:\r?\n|$)/.exec(source)?.[1]
  if (!name || head === undefined) return null
  const get = (key) => new RegExp(`^${key}:[ \\t]*(.*?)[ \\t]*(?:#.*)?$`, 'm').exec(head)?.[1].replace(/^(["'])(.*)\1$/, '$2')
  if (get('published') === 'false') return null
  if (when(get('date') || name[1]) > now) return null
  return { path: get('permalink') || `/posts/${get('slug') || name[2]}/`, hidden: get('hidden') === 'true' }
}

export const publicPosts = (dir, now) => readdirSync(dir)
  .map((file) => readPost(file, NAME.test(file) ? readFileSync(join(dir, file), 'utf8') : '', now))
  .filter(Boolean)

/** 나와야 하는 주소와 실제로 나온 주소를 비교한다. 순서는 보지 않는다 */
export function compare(want, got) {
  return {
    missing: want.filter((x) => !got.includes(x)),
    extra: [...new Set(got)].filter((x) => !want.includes(x)),
    repeated: got.filter((x, i) => got.indexOf(x) !== i),
  }
}
