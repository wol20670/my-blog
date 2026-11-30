---
layout: post
title: "TypeScript 첫걸음: 타입은 컴파일 시점에만 존재한다"
date: 2026-11-30 09:00:00 +0900
description: "JavaScript의 동적 타입 때문에 10 + '20'이 '1020'이 되는 문제를 TypeScript의 정적 타입으로 막는 것부터 시작했다. 그런데 실험해보니 tsx는 타입 에러가 있어도 그대로 실행되고, tsc도 에러를 내면서 JS 파일은 만들어냈다. 타입 검사와 실행이 분리되어 있다는 점, 그리고 tsconfig의 moduleDetection이 왜 필요한지 정리했다."
categories: [Exploration]
tags: [typescript, tsc, tsconfig, static-typing]
mermaid: true
---

## 들어가며

Next.js 수업에 들어가기 전에 TypeScript를 먼저 배웠다. 첫 시간에는 "TypeScript가 왜 필요한가"를 JavaScript와 비교하는 코드 하나로 시작했다.

TypeScript는 **JavaScript에 타입 문법을 추가한 언어**다. 브라우저와 Node.js는 TypeScript를 직접 이해하지 못하기 때문에, `tsc`(TypeScript Compiler)가 `.ts`를 `.js`로 번역한 뒤에 실행한다.

## JavaScript의 문제: 10 + '20'

```ts
function js(a: any, b: any) {
    return a + b;
}

console.log('js 방식의 문제 :', js(10, '20'));
```

```text
js 방식의 문제 : 1020
```

숫자 덧셈을 기대했는데 문자열 연결이 일어났다. JavaScript는 **동적 타입** 언어라서 변수와 매개변수에 어떤 값이든 들어갈 수 있고, 이런 실수는 실행해봐야 드러난다.

TypeScript는 Java처럼 변수, 매개변수, 반환값의 타입을 미리 적는 **정적 타입** 방식을 쓴다.

```ts
// 변수 : 자료형
// function 함수명() : 반환타입 {}
function ts(a: number, b: number): number {
    return a + b;
}

console.log('ts 의 장점 : ', ts(10, 20)); // 30
```

`ts(10, '20')`으로 호출하면 실행하기 전에 에러가 난다.

```text
error TS2345: Argument of type 'string' is not assignable to parameter of type 'number'.
```

| 항목 | JavaScript | TypeScript |
|------|------------|------------|
| 타입 결정 | 실행 중 값에 따라 (동적) | 코드에 적은 대로 (정적) |
| `add(10, '20')` | `'1020'` (조용히 실행) | 컴파일 에러 TS2345 |
| 오류 발견 시점 | 런타임 | 컴파일 시점 (에디터에서 바로) |
| 협업 | 함수가 뭘 받는지 코드를 읽어봐야 앎 | 시그니처만 봐도 앎 |

Java로 치면 `public String test() { return ""; }`의 `String` 위치가 TypeScript에서는 `function test(): string`처럼 뒤로 간다는 차이만 있다.

## 흥미로운 지점: 타입 에러가 있어도 실행된다

수업에서는 `npx tsx 파일.ts`로 코드를 바로 실행했다. 그런데 "컴파일 시점에 오류를 잡는다"는 말이 정확히 무슨 뜻인지 궁금해서, 타입 에러가 있는 코드를 일부러 실행해봤다.

```ts
function ts(a: number, b: number): number { return a + b; }
const r = ts(10, '20');   // 타입 에러
console.log('result:', r);
```

```text
$ npx tsx example.ts
result: 1020
```

**tsx는 타입 에러를 무시하고 그대로 실행했다.** 결과도 JavaScript와 똑같이 `1020`이다. `tsc`로 변환해봐도 비슷했다.

```text
$ npx tsc example.ts
example.ts(2,18): error TS2345: Argument of type 'string' is not assignable to parameter of type 'number'.
# 종료 코드 2, 하지만 example.js 파일은 생성됨
```

에러를 보고하면서도 `.js` 파일은 만들어낸다(`noEmitOnError` 기본값이 `false`라서). 여기서 알 수 있는 건, TypeScript에서는 **타입 검사와 JS 변환(실행)이 별개의 작업**이라는 점이다.

```mermaid
flowchart LR
    A[".ts 원본"] --> B["타입 검사<br/>(tsc, 에디터)"]
    A --> C["타입 지우기 → .js<br/>(tsc, tsx)"]
    B -->|에러 보고| D["개발자"]
    C --> E["Node.js / 브라우저 실행<br/>(타입 정보 없음)"]
```

타입은 실행 결과에 아무 영향을 주지 않고, 변환 단계에서 지워진다. 그러니 "TypeScript가 버그를 막아준다"는 건 **에러 메시지를 보고 개발자가 고쳤을 때**의 이야기다. tsx처럼 타입 검사 없이 실행하는 도구를 쓸 때는 에디터의 빨간 줄이나 `npx tsc --noEmit`으로 검사를 따로 돌려야 한다.

## tsconfig.json: 수업에서 남긴 옵션들

`npx tsc --init`으로 만들면 옵션이 수십 개 나오지만, 수업에서는 꼭 필요한 것만 남겼다.

```jsonc
{
  "compilerOptions": {
    "target": "es2022",
    "module": "nodenext",
    "moduleDetection": "force",
    "rootDir": "./",
    "outDir": "./dist",
    "strict": true,
    "types": ["node"],
    "skipLibCheck": true
  },
  "exclude": ["node_modules", "dist"]
}
```

| 옵션 | 의미 |
|------|------|
| `target` | 변환 결과 JS의 문법 버전 |
| `module` | `import`/`export` 처리 방식 (Node.js 기준) |
| `moduleDetection: "force"` | 모든 파일을 독립된 모듈로 취급 |
| `rootDir` / `outDir` | 원본 `.ts` 위치 / 변환된 `.js` 출력 위치 |
| `strict` | null 체크, 암묵적 `any` 금지 등 엄격한 검사. 항상 켠다 |
| `types` | `@types/node`의 타입(`console`, `process` 등) 사용 |
| `skipLibCheck` | `node_modules` 안 타입 파일 검사 생략 (속도) |

### moduleDetection을 빼면 생기는 일

`moduleDetection`은 처음엔 그냥 넘어갔는데, 다음 챕터 파일에 `let name = 'raccoon'`이 있어서 이 옵션을 바꿔 실험해봤다.

```ts
let name: string = 'raccoon';
```

```text
# moduleDetection: auto
error TS2451: Cannot redeclare block-scoped variable 'name'.

# moduleDetection: force
(에러 없음)
```

`import`/`export`가 없는 `.ts` 파일은 기본적으로 **스크립트**, 즉 전역 스코프로 취급된다. 그러면 기본 라이브러리에 이미 선언된 전역 `name`(브라우저의 `window.name`)과 이름이 겹치고, 챕터별 파일끼리도 같은 변수명을 쓰면 충돌한다. `force`로 두면 모든 파일이 각자의 모듈 스코프를 가지니까, 실습 파일마다 `User` 같은 이름을 자유롭게 다시 쓸 수 있다.

## 정리

- TypeScript는 JS에 정적 타입을 얹은 언어이고, `tsc`가 TS → JS로 번역한다.
- 타입 오류는 실행 전에 보고되지만, **보고만 할 뿐 실행을 막지는 않는다.** tsx는 타입을 검사하지 않고 지우기만 한다.
- 실행 결과의 JS에는 타입이 남지 않는다. 타입은 개발자를 위한 정보다.
- `moduleDetection: "force"`는 실습 파일들이 서로의 변수명과 충돌하지 않게 해준다.

## 더 학습하면 좋은 개념

- **`tsc --noEmit`과 `noEmitOnError`** — 실행 도구(tsx, esbuild, Next.js의 SWC)가 타입을 검사하지 않을 때 검사 단계를 따로 두는 방법이다.
- **Type Erasure** — 타입이 런타임에 사라진다는 점은 Java 제네릭의 타입 소거와 닮았다. 런타임에 타입으로 분기할 수 없는 이유와 연결된다.
- **`strict` 하위 옵션들** — `strictNullChecks`, `noImplicitAny` 등. `strict: true` 한 줄이 어떤 검사를 켜는지 알면 에러 메시지를 해석하기 쉬워진다.

## 참고 자료

- [TypeScript Handbook - The Basics](https://www.typescriptlang.org/docs/handbook/2/basic-types.html)
- [TSConfig Reference - moduleDetection](https://www.typescriptlang.org/tsconfig/#moduleDetection)
- [TSConfig Reference - noEmitOnError](https://www.typescriptlang.org/tsconfig/#noEmitOnError)
- [TSConfig Reference - strict](https://www.typescriptlang.org/tsconfig/#strict)
