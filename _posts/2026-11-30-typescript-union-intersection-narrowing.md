---
layout: post
title: "TypeScript 유니온과 인터섹션: |는 쓸 수 있는 게 줄고, &는 늘어난다"
date: 2026-11-30 10:30:00 +0900
description: "A | B(유니온)와 A & B(인터섹션)를 배우고 User | null로 로그인 여부를 처리하는 예제를 실습했다. 유니온을 '합치기'라고 배웠는데, 실제로는 쓸 수 있는 속성이 공통 속성으로 줄어들고, 인터섹션은 속성이 늘어나며 충돌하면 never가 됐다. 이름과 반대처럼 느껴지는 이유를 값의 집합으로 정리했다."
categories: [Exploration]
tags: [typescript, union-type, intersection-type, type-narrowing, null-check]
mermaid: true
---

## 들어가며

3편까지는 타입 하나에 값 하나를 맞추는 방식이었다. 이번에는 타입끼리 조합하는 두 연산자를 배웠다.

- `A | B` (유니온): A **이거나** B
- `A & B` (인터섹션): A **이면서 동시에** B

## 유니온: A이거나 B

```ts
let id: string | number | boolean;
id = 1;
id = 'user01';
id = true;
```

### 가장 많이 쓰는 형태: User | null

값이 없을 수도 있는 경우에 `null`과 유니온으로 묶는다. 로그인 상태에 따라 메시지를 다르게 출력하는 예제다.

```ts
type User = { id: number, name: string };

function printUserName(user: User | null): void {
    if (user === null) {
        console.log('로그인 해주세요~');
        return;
    }
    console.log(`${user.name} 님 환영합니다~`);
}

let loginUser: User | null = null;
printUserName(loginUser);
loginUser = { id: 1, name: 'raccoon' };
printUserName(loginUser);
```

```text
로그인 해주세요~
raccoon 님 환영합니다~
```

`if (user === null)` 검사를 빼면 컴파일 에러가 난다.

```ts
function f(user: User | null) { console.log(user.name); }
// error TS18047: 'user' is possibly 'null'.
```

Java에서는 이 검사를 깜빡하면 실행 중에 `NullPointerException`이 나는데, TypeScript는 `strict` 옵션(정확히는 `strictNullChecks`) 덕분에 **null일 수 있다는 사실을 타입에 적고, 확인하지 않으면 컴파일 단계에서 막는다.** `null` 검사 이후 줄에서는 TS가 `user`를 `User`로 좁혀준다. 2편의 `typeof` 좁히기와 같은 원리다.

```mermaid
flowchart TD
    A["user: User | null"] --> B{"user === null ?"}
    B -->|예| C["로그인 해주세요~<br/>return"]
    B -->|아니오| D["여기서 user: User<br/>user.name 사용 가능"]
```

## 인터섹션: A이면서 B

```ts
type Person = { name: string, age: number };
type Student = { school: string, salary: number };

type StudentPerson = Person & Student;

const sp: StudentPerson =
    { name: 'raccoon', age: 20, school: 'OO대학교', salary: 300000 };
```

`StudentPerson`은 두 타입의 속성을 **전부** 가져야 한다. 하나라도 빠지면 에러다.

## 흥미로운 지점: 이름과 반대로 움직인다

수업 주석에 유니온을 "합치기"라고 적어뒀는데, 실험하다 보니 헷갈리는 지점이 있었다. 유니온으로 합쳤는데 **쓸 수 있는 건 오히려 줄어든다.**

```ts
let id = 1 as string | number;
id.toUpperCase();
// error TS2339: Property 'toUpperCase' does not exist on type 'string | number'.
//   Property 'toUpperCase' does not exist on type 'number'.
```

```ts
type Cat = { name: string, meow: () => void };
type Dog = { name: string, bark: () => void };

function g(p: Cat | Dog) {
    p.name;    // OK: 둘 다 가진 속성
    p.meow();  // error TS2339: Property 'meow' does not exist on type 'Cat | Dog'.
}
```

반대로 인터섹션은 "교집합"인데 속성이 **늘어난다.** 그리고 같은 이름의 속성 타입이 충돌하면 이렇게 된다.

```ts
type A = { x: string };
type B = { x: number };
const ab: A & B = { x: 'a' };
// error TS2322: Type 'string' is not assignable to type 'never'.
```

`x`가 string이면서 동시에 number인 값은 없으니 `never`(어떤 값도 들어갈 수 없는 타입)가 된다.

이게 이해된 건 타입을 **"들어갈 수 있는 값의 집합"**으로 보고 나서였다.

| 관점 | `A \| B` (유니온) | `A & B` (인터섹션) |
|------|------------------|--------------------|
| 값의 집합 | 합집합: 더 많은 값이 들어올 수 있음 | 교집합: 두 조건을 모두 만족하는 값만 |
| 안전하게 쓸 수 있는 속성 | **공통 속성만** (줄어듦) | **양쪽 속성 전부** (늘어남) |
| 대표 용도 | `User \| null`, `string \| number` | 여러 타입 조합해서 확장 |
| 같은 속성 타입이 충돌하면 | 상관없음 (어느 한쪽이면 됨) | `never` |

`Cat | Dog`에는 고양이도 강아지도 들어올 수 있다. 그러니 TS 입장에서는 어떤 값이 올지 모르는 상태에서 **둘 다 확실히 가진 것만** 허락할 수 있다. 반대로 `Person & Student`는 두 조건을 다 만족하는 값만 들어오니, 그 값은 양쪽 속성을 모두 갖고 있다고 보장된다.

결국 유니온에서 특정 타입의 기능을 쓰려면 `typeof`, `=== null`, `in` 같은 검사로 **좁힌 다음에** 써야 한다. `User | null` 예제가 정확히 그 패턴이었다.

## 정리

- `A | B`는 A이거나 B. `null`과 묶어서 "없을 수도 있는 값"을 표현할 때 가장 많이 쓴다.
- `strict` 모드에서는 null 검사를 하지 않으면 컴파일 에러가 나서, NPE 같은 실수를 미리 막는다.
- `A & B`는 A이면서 B. 두 타입의 속성을 모두 가진 타입을 만든다. 같은 속성의 타입이 충돌하면 `never`가 된다.
- 값의 집합으로 보면 유니온은 넓어지고(쓸 수 있는 속성은 줄고), 인터섹션은 좁아진다(쓸 수 있는 속성은 늘고).

## 더 학습하면 좋은 개념

- **판별 유니온(Discriminated Union)** — `{ status: 'loading' } | { status: 'success', data: T }`처럼 공통 필드로 분기하는 패턴. React의 로딩/에러 상태 관리에 자주 쓰인다.
- **`in` 연산자 좁히기** — `'meow' in p`로 `Cat | Dog`를 구분하는 방법이다.
- **옵셔널 체이닝(`?.`)과 널 병합(`??`)** — `User | null`을 매번 `if`로 검사하지 않고 짧게 다루는 JS 문법이다.
- **`never` 타입과 exhaustive check** — 유니온의 모든 경우를 처리했는지 컴파일러가 확인하게 만드는 방법이다.

## 참고 자료

- [TypeScript Handbook - Union Types](https://www.typescriptlang.org/docs/handbook/2/everyday-types.html#union-types)
- [TypeScript Handbook - Intersection Types](https://www.typescriptlang.org/docs/handbook/2/objects.html#intersection-types)
- [TypeScript Handbook - Narrowing](https://www.typescriptlang.org/docs/handbook/2/narrowing.html)
- [TSConfig Reference - strictNullChecks](https://www.typescriptlang.org/tsconfig/#strictNullChecks)
