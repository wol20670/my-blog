# Room 리디자인 인수인계

인수인계 문서는 포트폴리오 저장소에 하나로 관리한다.

- 로컬: `../Portfolio/docs/HANDOFF.md` (두 저장소를 나란히 둔 경우)
- GitHub: https://github.com/wol20670/wol20670.github.io/blob/main/docs/HANDOFF.md

블로그에서 특히 주의할 것:

- `main`에 푸시하면 바로 운영 배포된다.
- **스쿼시 병합을 하지 않는다.** 모든 글이 병합한 날 수정된 것으로 표시된다.
- 글 내용과 무관하게 `_posts`를 한꺼번에 바꾸는 커밋에는 메시지에 `[skip lastmod]`를 넣는다.
- 태그는 정해 둔 20개 안에서 글마다 1~3개를 고른다.
- `assets/js/room-scene.js`는 포트폴리오의 `src/room/scene.ts`에서 만든 파일이다. 직접 고치면 테스트가 실패해 배포되지 않는다. 포트폴리오에서 `npm run room:sync`로 다시 만든다.
- 스크립트를 고친 뒤에는 `node --test tools/test/blog.test.mjs`를 실행한다. 글만 쓸 때는 필요 없다.
- 저장소 루트에 새 문서를 두면 `_config.yml`의 `exclude`에도 넣는다. 넣지 않으면 사이트에 공개된다.
- 글 작성 규칙은 저장소 루트의 `CLAUDE.md`를 따른다.
