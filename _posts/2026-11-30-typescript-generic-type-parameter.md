---
layout: post
title: "TypeScript 제네릭: 빈 배열의 첫 번째 원소는 T일까?"
date: 2026-11-30 11:00:00 +0900
description: "호출할 때 타입이 결정되는 제네릭 함수 test<T>와 getFirst<T>를 실습했다. Java의 List<MemberDTO>와 같은 개념이라 익숙했는데, getFirst에 빈 배열을 넣어보니 반환 타입은 T인데 실제로는 undefined가 나와 런타임 TypeError가 났다. 기본 strict 설정이 배열 인덱스 접근을 낙관적으로 본다는 점과 noUncheckedIndexedAccess를 정리했다."
categories: [Exploration]
tags: [typescript, generic, type-inference, strict-mode]
---

## 들어가며

1~4편에서 배운 타입들은 함수를 만들 때 타입이 정해져 있었다. 그런데 "어떤 타입이든 받아서 같은 타입으로 돌려주는 함수"는 어떻게 만들까? `any`로 받으면 2편에서 본 것처럼 타입 정보가 사라진다. 이때 쓰는 게 제네릭이다.

## 기본 문법

```ts
// function 함수명<T>(value: T): T {}
// 함수를 호출할 때 전달되는 값에 따라 T가 결정된다
function test<T>(value: T): T {
    return value;
}

const num = test<number>(10);     // 타입을 직접 명시 → num: number
const str = test('raccoon');      // 전달된 값으로 추론 → str: string
```

`T`는 **타입을 담는 매개변수**다. 함수 매개변수 `value`가 호출할 때 값을 받듯이, `T`는 호출할 때 타입을 받는다. 2편의 타입 추론이 여기서도 동작해서, `<string>`을 안 적어도 `'raccoon'`을 보고 `T = string`으로 정해진다.

| 방식 | 입력 | 반환 타입 | 문제 |
|------|------|-----------|------|
| `(value: any): any` | 아무거나 | `any` | 타입 정보가 사라짐 |
| `(value: number): number` | number만 | `number` | 타입마다 함수를 새로 만들어야 함 |
| `<T>(value: T): T` | 아무거나 | **넣은 타입 그대로** | - |

## 배열과 함께 쓰기: getFirst

```ts
type Member = {
    id: number,
    name: string
}

// Java의 List<MemberDTO>와 같은 의미
const memberList: Member[] = [
    { id: 1, name: 'raccoon' },
    { id: 2, name: 'tiger' }
];

function getFirst<T>(list: T[]): T {
    return list[0];
}

console.log(getFirst<Member>(memberList));
```

```text
{ id: 1, name: 'raccoon' }
```

`getFirst`는 `Member[]`를 넣으면 `Member`를, `number[]`를 넣으면 `number`를 돌려준다. Java의 `List<MemberDTO>`, `<T> T getFirst(List<T> list)`와 거의 같은 모양이라 바로 이해됐다.

## 흥미로운 지점: 빈 배열을 넣으면?

`getFirst`의 반환 타입은 `T`다. 그럼 빈 배열을 넣으면 어떻게 될까?

```ts
const first = getFirst<{ id: number }>([]);
console.log(first.id);
```

**컴파일 에러가 없다.** `first`의 타입은 `{ id: number }`라서 `first.id`도 당연히 허용된다. 그런데 실행하면:

```text
TypeError: Cannot read properties of undefined (reading 'id')
```

빈 배열의 `[0]`은 `undefined`인데, 타입은 `T`라고 말하고 있다. 4편에서 `User | null`은 null 검사를 안 하면 컴파일 에러가 났는데, 배열 인덱스 접근은 `strict: true`여도 **"그 자리에 값이 있을 것"이라고 낙관적으로 가정**한다. 모든 `arr[i]`에 `undefined` 검사를 강제하면 너무 번거로워지니까 기본값에서는 빠져 있는 것이다.

이 검사를 켜는 옵션이 `noUncheckedIndexedAccess`다. 켜고 같은 코드를 검사하면 함수 정의에서 바로 막힌다.

```text
error TS2322: Type 'T | undefined' is not assignable to type 'T'.
  'T' could be instantiated with an arbitrary type which could be unrelated to 'T | undefined'.
```

`list[0]`의 타입이 `T | undefined`로 바뀌어서, 반환 타입을 솔직하게 고쳐야 한다.

```ts
function getFirst<T>(list: T[]): T | undefined {
    return list[0];
}

const first = getFirst(memberList);
console.log(first?.name);   // undefined일 수 있으니 확인하고 사용
```

| 설정 | `list[0]`의 타입 | 빈 배열일 때 |
|------|------------------|--------------|
| `strict: true` (수업 설정) | `T` | 컴파일 통과, 런타임 TypeError |
| `+ noUncheckedIndexedAccess` | `T \| undefined` | 컴파일 시점에 처리하도록 강제 |

`strict`라고 모든 걸 잡아주는 건 아니고, 어디까지 검사할지는 결국 설정의 선택이라는 걸 알게 됐다.

## 정리

- 제네릭 `<T>`는 호출할 때 결정되는 타입 매개변수다. 명시할 수도 있고, 전달한 값으로 추론하게 둘 수도 있다.
- `any`와 달리 **넣은 타입이 그대로 반환 타입까지 이어진다.**
- Java의 `List<MemberDTO>`, 제네릭 메서드와 같은 개념이다.
- 배열 인덱스 접근은 기본적으로 `undefined` 가능성을 검사하지 않는다. 필요하면 `noUncheckedIndexedAccess`를 켜거나 반환 타입에 `| undefined`를 명시한다.

## 더 학습하면 좋은 개념

- **제네릭 제약(`<T extends { id: number }>`)** — "아무 타입"이 아니라 "id를 가진 타입"만 받도록 제한하는 방법. Java의 `<T extends Comparable<T>>`와 같은 역할이다.
- **제네릭 타입 별칭(`type ApiResponse<T> = { data: T, error: string | null }`)** — 3편의 `type`과 제네릭을 합쳐서, 응답 형태를 한 번 정의하고 데이터 타입만 바꿔 쓸 수 있다.
- **유틸리티 타입(`Partial<T>`, `Pick<T, K>`, `Omit<T, K>`)** — TS가 기본 제공하는 제네릭 타입들. 수정 폼처럼 일부 필드만 필요한 경우에 자주 쓴다.
- **`useState<T>`** — React + TypeScript에서 제네릭을 가장 먼저 만나는 곳. `useState<User | null>(null)`처럼 4편의 유니온과 함께 쓴다.

## 참고 자료

- [TypeScript Handbook - Generics](https://www.typescriptlang.org/docs/handbook/2/generics.html)
- [TSConfig Reference - noUncheckedIndexedAccess](https://www.typescriptlang.org/tsconfig/#noUncheckedIndexedAccess)
- [TypeScript Handbook - Utility Types](https://www.typescriptlang.org/docs/handbook/utility-types.html)
