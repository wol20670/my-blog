---
layout: post
title: "TypeScript 타입 별칭: DTO 같지만 DTO는 아니다"
date: 2026-11-30 10:00:00 +0900
description: "같은 객체 구조를 여러 곳에서 반복해 적는 문제를 type 별칭으로 해결했다. 수업에서는 Java의 DTO 같은 역할이라고 배웠는데, 실험해보니 변수에 담은 객체는 속성이 하나 더 있어도 그대로 대입되고 객체 리터럴만 막혔다. 이름이 아니라 모양으로 타입을 비교하는 구조적 타이핑을 정리했다."
categories: [Exploration]
tags: [typescript, type-alias, structural-typing, dto]
---

## 들어가며

2편에서 객체 타입을 변수 선언 자리에 직접 적었다. 그런데 같은 구조의 객체가 여러 개 필요해지면 문제가 생긴다.

```ts
const user1: { id: number, name: string, age: number } = { id: 1, name: 'raccoon', age: 20 };
const user2: { id: number, name: string, age: number } = { id: 2, name: 'tiger', age: 40 };
```

- 같은 구조를 쓰는 곳마다 반복해서 적어야 한다.
- 구조가 바뀌면(예: `email` 추가) 모든 곳을 찾아서 고쳐야 한다.

## type 별칭

구조를 미리 `type`으로 선언해두고, 변수에는 그 이름을 붙인다.

```ts
type User = {
    id: number,
    name: string,
    age: number
}

const user1: User = { id: 1, name: 'raccoon', age: 20 };
const user2: User = { id: 2, name: 'tiger', age: 40 };
```

이제 구조가 바뀌면 `type User` 한 곳만 고치면 된다. 수업에서는 이걸 **Java의 DTO 같은 역할**이라고 설명했다. 데이터의 모양을 한 곳에 정의하고, 여러 곳에서 그 이름으로 쓴다는 점에서 딱 맞는 비유다.

## 흥미로운 지점: 이름이 아니라 모양을 본다

DTO 비유가 어디까지 맞는지 궁금해서 실험해봤다. Java라면 `UserDTO` 타입 변수에는 `UserDTO`(또는 하위 클래스) 객체만 들어갈 수 있다. 필드가 똑같아도 다른 클래스면 안 된다.

TypeScript에서는 `User`라는 이름으로 만들지 않은 객체도 들어간다.

```ts
const obj = { id: 1, name: 'a', price: 1 };
let menu3: { id: number, name: string } = obj;   // 에러 없음
```

`obj`에는 `price`라는 속성이 더 있는데도 통과한다. 그런데 같은 내용을 객체 리터럴로 바로 넣으면 막힌다.

```ts
let menu2: { id: number, name: string } = { id: 1, name: 'a', price: 1 };
// error TS2353: Object literal may only specify known properties,
//   and 'price' does not exist in type '{ id: number; name: string; }'.
```

처음엔 일관성이 없어 보였는데, 이유는 두 가지 규칙이 따로 동작하기 때문이었다.

| 규칙 | 내용 | 적용 대상 |
|------|------|-----------|
| **구조적 타이핑** | 타입 이름이 아니라 **필요한 속성을 다 갖고 있는지**로 호환성을 판단한다. 더 많이 가진 건 괜찮다 | 모든 대입 |
| **초과 속성 검사** | 객체 리터럴에 선언되지 않은 속성이 있으면 오타일 가능성이 높으니 에러를 낸다 | 객체 리터럴을 바로 대입할 때만 |

`obj`처럼 이미 다른 곳에서 만들어진 객체는 다른 용도로도 쓰일 수 있으니 속성이 더 있어도 허용한다. 반면 `{ ... }`를 그 자리에서 바로 적었다면 `price`는 거의 확실히 실수라서 잡아준다.

| 비교 | Java DTO | TypeScript `type` |
|------|----------|-------------------|
| 호환성 판단 | 클래스 이름과 상속 관계 (명목적 타이핑) | 속성의 모양 (구조적 타이핑) |
| 런타임 존재 | 클래스로 존재, `instanceof` 가능 | 컴파일 후 사라짐 |
| 새 타입을 만드나 | 만든다 | 기존 모양에 **이름만 붙인다** |

그래서 `type`은 정확히는 새 타입을 만드는 게 아니라 **타입에 별명을 붙이는 것**이다. "alias"라는 이름이 그 뜻이다. 1편에서 본 것처럼 타입은 실행 시점에 사라지니까, 런타임에 "이 객체가 User인가?"를 `instanceof`로 확인할 수도 없다.

## 정리

- 반복되는 객체 구조는 `type`으로 한 번 선언하고 이름으로 재사용한다. 수정할 곳이 한 곳으로 줄어든다.
- 역할은 DTO와 비슷하지만, TypeScript는 **이름이 아니라 모양**으로 타입을 비교한다.
- 속성이 더 있는 객체도 대입되지만, 객체 리터럴을 바로 넣을 때는 초과 속성 검사가 오타를 잡아준다.

## 더 학습하면 좋은 개념

- **`interface`와 `type`의 차이** — 객체 모양을 정의하는 또 다른 방법. 선언 병합, `extends` 등 차이가 있어서 팀에서 어느 쪽을 쓸지 정하는 기준이 된다.
- **명목적 타이핑 흉내 내기(Branded Type)** — `UserId`와 `OrderId`가 둘 다 `number`라 섞이는 문제를 막을 때 쓰는 패턴이다.
- **런타임 검증 라이브러리(zod 등)** — 타입은 런타임에 사라지니, API 응답이 정말 `User` 모양인지는 별도로 검증해야 한다.

## 참고 자료

- [TypeScript Handbook - Type Aliases](https://www.typescriptlang.org/docs/handbook/2/everyday-types.html#type-aliases)
- [TypeScript Handbook - Type Compatibility](https://www.typescriptlang.org/docs/handbook/type-compatibility.html)
- [TypeScript Handbook - Excess Property Checks](https://www.typescriptlang.org/docs/handbook/2/objects.html#excess-property-checks)
