---
layout: post
title: "TypeScript 기본 타입: any는 검사를 끄고, unknown은 검사를 미룬다"
date: 2026-11-30 09:30:00 +0900
description: "타입 주석과 타입 추론, 배열/튜플/객체 타입, readonly와 선택 속성, 함수 타입을 실습했다. any로 선언한 변수에 toUpperCase()를 호출하니 컴파일은 통과하고 런타임에 TypeError가 났고, 같은 코드를 unknown으로 바꾸니 컴파일 시점에 막혔다. 둘의 차이를 typeof 좁히기와 함께 정리했다."
categories: [Exploration]
tags: [typescript, type-inference, any, unknown, type-narrowing]
mermaid: true
---

## 들어가며

1편에서 TypeScript가 "실행 전에 타입 오류를 알려주는 언어"라는 걸 봤다. 이번에는 실제로 타입을 어떻게 적는지, 기본 타입들을 하나씩 실습했다. 대부분 Java와 비슷해서 금방 익숙해졌는데, `any`와 `unknown`의 차이는 직접 실행해보고서야 확실히 이해됐다.

## 타입 주석과 타입 추론

```ts
// 1. 타입 주석: 변수명 뒤에 ": 타입"
let name: string = 'raccoon';

// 2. 타입 추론: 초기값을 보고 TS가 알아서 number로 지정
let age = 20;
```

`age`에는 `: number`를 안 적었지만 TS가 대입 연산자 오른쪽 값을 보고 `number`로 추론한다. 그래서 나중에 `age = '스물'`을 넣으면 에러가 난다. Java의 `var`와 비슷하게, **초기값이 있으면 굳이 타입을 적지 않아도 된다.**

## 배열과 튜플

```ts
let scores: number[] = [10, 20, 30];        // 가장 많이 쓰는 형태
let scores2: Array<number> = [10, 20, 30];  // 제네릭 형태

// 튜플: 길이와 각 위치의 타입이 고정된 배열
let person: [string, number] = ['raccoon', 20];
```

튜플은 순서까지 타입이다. 순서를 바꿔 넣으면 위치마다 에러가 난다.

```ts
person = [20, 'raccoon'];
// error TS2322: Type 'number' is not assignable to type 'string'.
// error TS2322: Type 'string' is not assignable to type 'number'.
```

## 객체 타입: readonly와 선택 속성

```ts
let menu: {
    readonly id: number,   // 읽기 전용
    name: string,
    email?: string         // 선택 속성 (있어도 되고 없어도 됨)
} = { id: 1, name: 'raccoon' };
```

`email?`이 선택 속성이라 `email` 없이 만들어도 된다. 수업에서 주석으로 막아둔 두 줄을 풀어보면 이렇게 나온다.

```ts
menu.id = 2;
// error TS2540: Cannot assign to 'id' because it is a read-only property.

menu.price = 2000;
// error TS2339: Property 'price' does not exist on type '{ readonly id: number; name: string; email?: string | undefined; }'.
```

에러 메시지를 보면 `email?: string`이 실제로는 `email?: string | undefined`로 취급된다는 것도 알 수 있다. JavaScript 객체는 아무 때나 속성을 추가할 수 있지만, TypeScript에서는 **선언한 모양 밖으로 나갈 수 없다.**

## 함수 타입

```ts
// function 함수명(매개변수: 타입): 반환타입 {}
function add(a: number, b: number): string {
    return "a + b 의 결과 : " + (a + b);
}

// 화살표 함수, 반환값이 없으면 void
const multiply = (a: number, b: number): void => console.log(a * b);
```

## 흥미로운 지점: any vs unknown

둘 다 "어떤 값이든 들어갈 수 있는 타입"이다. 그런데 사용할 때 동작이 완전히 다르다.

### any: 컴파일은 통과, 런타임에 터진다

```ts
let test: any = 'hi';
test = 20;
console.log(test.toUpperCase());
```

`any`는 타입 검사를 포기한다는 뜻이라 컴파일 에러가 없다. 그런데 실행하면:

```text
TypeError: test.toUpperCase is not a function
```

`test`에는 이미 숫자 `20`이 들어 있어서 `toUpperCase`가 없다. 1편에서 TypeScript를 쓰는 이유가 "실행 전에 오류를 잡기 위해서"였는데, `any`를 쓰면 정확히 그 이점을 버리고 **JavaScript처럼 동작한다.**

### unknown: 확인하기 전에는 못 쓴다

```ts
let test2: unknown = 'hi';
test2 = 20;
test2.toUpperCase();
// error TS18046: 'test2' is of type 'unknown'.
```

`unknown`도 어떤 값이든 받지만, **사용하기 전에 타입을 확인하라고 강제**한다. `typeof`로 확인한 블록 안에서는 TS가 타입을 좁혀준다.

```ts
if (typeof test2 === 'string') {
    // 이 블록 안에서 test2는 string이 확실하다
    console.log(test2.toUpperCase());
}
```

```mermaid
flowchart TD
    A["값을 꺼내 쓰려 함<br/>test.toUpperCase()"] --> B{선언 타입}
    B -->|any| C["검사 없이 통과"] --> D["런타임 TypeError 가능"]
    B -->|unknown| E{"typeof 등으로<br/>확인했나?"}
    E -->|아니오| F["컴파일 에러 TS18046"]
    E -->|예| G["좁혀진 타입으로 안전하게 사용"]
```

| 항목 | `any` | `unknown` |
|------|-------|-----------|
| 아무 값이나 대입 | 가능 | 가능 |
| 바로 속성/메서드 사용 | 가능 (검사 안 함) | 불가 (컴파일 에러) |
| 오류 발견 시점 | 런타임 | 컴파일 시점 |
| 쓰는 곳 | 가급적 쓰지 않음 | 외부 API 응답, `JSON.parse()` 결과 등 타입을 미리 알 수 없는 값 |

정리하면 **`any`는 검사를 끄는 것**이고, **`unknown`은 검사를 사용 시점까지 미루는 것**이다. 그래서 `unknown`을 "안전한 any"라고 부른다. `fetch` 응답처럼 바깥에서 들어오는 데이터는 TS가 모양을 알 수 없으니, `any` 대신 `unknown`으로 받고 확인한 뒤에 쓰는 게 맞다.

## 정리

- 초기값이 있으면 타입 추론에 맡기고, 없거나 의도를 드러내고 싶을 때 타입 주석을 쓴다.
- 튜플은 길이와 위치별 타입까지 고정된다.
- 객체 타입에서 `readonly`는 수정을, 선언하지 않은 속성은 추가를 막는다. `?`는 선택 속성이다.
- `any`는 TS의 이점을 버린다. 타입을 모르는 값은 `unknown`으로 받고 `typeof`로 좁혀서 쓴다.

## 더 학습하면 좋은 개념

- **타입 좁히기(Narrowing)** — `typeof` 외에도 `instanceof`, `in`, 동등 비교로 좁힐 수 있다. 4편의 `User | null` 처리와 바로 이어진다.
- **사용자 정의 타입 가드(`value is Type`)** — `unknown`으로 받은 API 응답의 객체 모양을 검사하는 함수를 만들 때 쓴다.
- **`as` 타입 단언** — 검사 없이 "이 타입이라고 믿어라"라고 말하는 문법. `any`와 비슷한 위험이 있어서 언제 써도 되는지 알아두면 좋다.

## 참고 자료

- [TypeScript Handbook - Everyday Types](https://www.typescriptlang.org/docs/handbook/2/everyday-types.html)
- [TypeScript Handbook - Object Types](https://www.typescriptlang.org/docs/handbook/2/objects.html)
- [TypeScript Handbook - Narrowing](https://www.typescriptlang.org/docs/handbook/2/narrowing.html)
- [TypeScript 3.0 Release Notes - The unknown type](https://www.typescriptlang.org/docs/handbook/release-notes/typescript-3-0.html#new-unknown-top-type)
