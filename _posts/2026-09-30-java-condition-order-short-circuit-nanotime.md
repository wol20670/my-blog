---
layout: post
title: "조건 순서를 바꿨더니 빨라졌다? nanoTime이 잰 건 if가 아니었다"
date: 2026-09-30 11:21:00 +0900
description: "제어문 수업에서 '자주 참이 되는 조건을 앞에 두면 빠르다'는 걸 System.nanoTime()으로 재 보는 실습을 했다. 다시 돌려 보니 '효율적인 순서' 블록은 25살에게 학생 할인을 주고 있었고, 잰 시간은 타이머 눈금(100ns) 수준이었다. 블록 순서를 뒤집으면 먼저 실행된 쪽이 느리게 나왔다. 조건 순서가 실제로 의미를 가지는 &&/|| 단축 평가를 따로 실험해서 정리했다."
categories: [Exploration]
tags: [java, control-flow, short-circuit, microbenchmark]
mermaid: true
---

## 들어가며

자바 둘째 주는 `if`/`switch`, `for`/`while`/`do-while`, 메서드 기초였다. 대부분은 문법을 손에 익히는 실습이었는데, 조건문 파일 하나에 성능 이야기가 들어 있었다.

> `&&`는 첫 번째 피연산자가 false면 두 번째를 실행하지 않는다. false 확률이 높은 조건을 좌항에 쓰는 것이 대규모 트래픽 관점에서 유리하다.

이 설명 아래에 "비효율적 조건 순서"와 "효율적 조건 순서"를 `System.nanoTime()`으로 재서 비교하는 코드가 있었다. 정리하면서 그대로 다시 돌려 봤는데, 출력부터 이상했다.

## 실습 코드와 첫 실행 결과

```java
int age = 25;
String discount;

System.out.println("=========== 비효율적 조건 순서 ===========");
long startTime = System.nanoTime();
if (age <= 19) {          // 드문 조건
    discount = "학생 할인 가능";
} else {
    discount = "할인 불가";
}
long endTime = System.nanoTime();
System.out.println("결과 : " + discount + ", 시간 : " + (endTime - startTime) + "(ns)");

System.out.println("=========== 효율적 조건 순서 ===========");
long startTime2 = System.nanoTime();
if (age > 19) {           // 자주 발생 조건
    discount = "학생 할인 가능";
} else {
    discount = "할인 불가";
}
long endTime2 = System.nanoTime();
System.out.println("결과 : " + discount + ", 시간 : " + (endTime2 - startTime2) + "(ns)");
```

복사본을 컴파일해서 6번 실행했다(JDK 21, Windows).

| 실행 | 비효율적 순서 | 효율적 순서 |
|------|---------------|-------------|
| 1 | 할인 불가, 1100ns | **학생 할인 가능**, 1400ns |
| 2 | 할인 불가, 1000ns | **학생 할인 가능**, 900ns |
| 3 | 할인 불가, 1000ns | **학생 할인 가능**, 900ns |
| 4 | 할인 불가, 1000ns | **학생 할인 가능**, 800ns |
| 5 | 할인 불가, 1100ns | **학생 할인 가능**, 900ns |
| 6 | 할인 불가, 4100ns | **학생 할인 가능**, 900ns |

문제가 두 개 보인다.

1. **결과가 다르다.** 조건만 `age > 19`로 뒤집고 분기 안의 문자열은 그대로 둬서, "효율적인" 쪽은 25살에게 학생 할인을 준다. 순서를 바꾸려면 분기 내용도 같이 바꿔야 한다.
2. **숫자가 전부 100의 배수다.** 1000, 900, 800… 정수 비교 한 번을 잰 값치고 너무 크고, 너무 딱 떨어진다.

1번은 단순 실수라 넘어가고, 2번을 따라가 봤다.

## nanoTime은 100ns 단위로만 움직였다

`if`를 빼고 `nanoTime()`을 연달아 두 번 부른 차이를 8번 찍었다.

```java
long s = System.nanoTime();
long e = System.nanoTime();
System.out.println(e - s);
```

```text
빈 구간: [100, 0, 0, 0, 100, 0, 0, 100]
빈 구간: [100, 100, 100, 0, 0, 100, 0, 0]
```

아무것도 안 했는데 0 아니면 100이다. 이 환경에서 `nanoTime()` 값은 100ns 단위로만 바뀐다는 뜻이다. Javadoc도 이걸 분명히 적어 둔다.

> This method provides nanosecond precision, but not necessarily nanosecond resolution (that is, how frequently the value changes).

반환 단위가 나노초일 뿐, 1ns마다 값이 바뀐다는 보장은 없다. 정수 비교 한 번은 1ns보다 훨씬 짧으니, 이 타이머로는 애초에 보이지 않는 크기다. 표의 800~1100ns는 `if`가 아니라 측정 구간 앞뒤에서 생기는 다른 비용이 찍힌 값이다.

## 순서를 뒤집으면 먼저 실행된 쪽이 느리다

그럼 뭐가 찍힌 걸까. 두 블록의 순서를 바꿔서 "효율적" 조건(`age > 19`)을 먼저 재 봤다.

```text
뒤집은 순서: 첫 블록 2400ns, 둘째 블록 500ns
뒤집은 순서: 첫 블록 2500ns, 둘째 블록 500ns
뒤집은 순서: 첫 블록 1700ns, 둘째 블록 400ns
```

이번엔 `age > 19`가 느리다. 어떤 조건이냐와 상관없이 **먼저 실행된 블록이 느리게 나온다.** 원래 실습에서 "비효율적" 쪽이 대체로 조금 더 느렸던 것도 그 블록이 먼저 실행됐기 때문으로 보는 게 맞다. 첫 실행 쪽이 느린 정확한 이유(캐시가 비어 있는 상태, 인터프리터로 처음 실행되는 바이트코드 등)를 여기서 하나로 짚을 수는 없다. 그래도 조건 순서가 아니라 실행 순서를 재고 있었다는 건 분명하다.

사실 측정 전에 따져 볼 수도 있었다. `if (조건) {...} else {...}`는 조건이 하나라 참이든 거짓이든 비교는 정확히 한 번이다. `age <= 19`와 `age > 19`는 서로 정반대 조건이라 "드문 조건"과 "자주 발생하는 조건"으로 나눌 수도 없다. 줄일 비교 자체가 없다.

## 조건 순서가 진짜 의미 있는 곳: &&와 ||

수업 주석의 원래 주장은 `&&` 단축 평가 이야기였다. 실습 코드에는 `&&`가 아예 없었으니, 주석 속 회원가입 예시를 직접 재현했다.

- 아이디 중복 검사: 느림 (200ms `sleep`으로 흉내)
- 비밀번호 길이 검사: 빠름
- 이번 입력은 **비밀번호가 실패**하는 경우

```java
static boolean fastCheck(boolean r) { fastCalls++; return r; }
static boolean slowCheck(boolean r) { slowCalls++; sleep(200); return r; }

boolean r1 = slowCheck(idOk) && fastCheck(pwOk);   // 느린 검사가 앞
boolean r2 = fastCheck(pwOk) && slowCheck(idOk);   // 빠른 검사가 앞
boolean r3 = fastCheck(pwOk) &  slowCheck(idOk);   // 단축 평가 없는 &
boolean r4 = fastCheck(true) && slowCheck(true);   // 둘 다 통과
```

| 식 | 결과 | 시간 | slow 호출 | fast 호출 |
|----|------|------|-----------|-----------|
| `slow && fast` | false | 210~215ms | 1 | 1 |
| `fast && slow` | false | **0ms** | **0** | 1 |
| `fast & slow` | false | 200~214ms | 1 | 1 |
| `fast && slow` (둘 다 통과) | true | 201~203ms | 1 | 1 |

여기서는 순서 차이가 확실하게 보인다. 호출 횟수를 보면 이유도 바로 나온다. 왼쪽이 false로 끝나면 오른쪽 메서드는 **아예 호출되지 않는다.** JLS도 `&&`를 이렇게 정의한다.

> The conditional-and operator `&&` is like `&`, but evaluates its right-hand operand only if the value of its left-hand operand is true.

```mermaid
flowchart LR
    A[왼쪽 평가] -->|false| F[결과 false<br/>오른쪽은 실행 안 함]
    A -->|true| B[오른쪽 평가]
    B --> R[오른쪽 값이 결과]
```

표에서 같이 봐야 할 점이 두 가지 있다.

- **`&`는 단축 평가를 안 한다.** boolean에 쓰면 결과는 `&&`와 같아도 양쪽을 다 실행한다. 그래서 느린 검사를 뒤에 둬도 200ms가 걸렸다.
- **둘 다 통과하면 순서는 상관없다.** 마지막 줄처럼 결국 양쪽을 다 실행하니까. 순서로 이득을 보는 건 앞쪽 조건에서 결과가 정해지는 경우뿐이다. 그래서 주석의 "false 확률이 높은 조건을 앞에"라는 말은 정확히는 **"싸고, 결과를 빨리 확정 짓는 조건을 앞에"**로 읽어야 한다.

정리하면 순서가 의미를 갖는 조건은 다음과 같다.

| 구조 | 순서가 영향을 주나 | 이유 |
|------|---------------------|------|
| `if (c) ... else ...` | 아니다 | 비교는 항상 1번 |
| `if / else if / else` 체인 | 그렇다 | 앞에서 걸리면 뒤 비교는 안 함 |
| `a && b` | 그렇다 | `a`가 false면 `b` 실행 안 함 |
| `a \|\| b` | 그렇다 | `a`가 true면 `b` 실행 안 함 |
| `a & b`, `a \| b` (boolean) | 아니다 | 양쪽 모두 실행 |

실무에서는 성능보다 안전 때문에 이 순서를 쓰는 경우가 더 많다. `if (user != null && user.isActive())`는 순서를 바꾸면 `NullPointerException`이 난다.

## 같은 챕터의 다른 실습

나머지 파일도 전부 실행해 봤다. 눈에 띈 건 할인율 실습(`Application02`) 하나였다.

```java
/* 나이가 65세 이상이면 노약자 30% 할인 */
...
} else if (age >= 60) {
    discountRate = 0.3;
}
```

| 입력 나이 | 출력 |
|-----------|------|
| 5 | 할인율 : 50.0% |
| 13 | 할인율 : 0.0% |
| 60 | 할인율 : 30.0% |
| 64 | 할인율 : 30.0% |
| 65 | 할인율 : 30.0% |

요구사항 주석은 65세인데 코드는 60이라 60~64세도 할인을 받는다. 경곗값인 64와 65를 넣어 보지 않으면 모르고 넘어가는 종류의 버그다. 조건문 실습에서 진짜 챙겨야 할 건 나노초보다 경곗값이었다.

| 실습 | 내용 | 실행 결과 |
|------|------|-----------|
| `if`/`else if` 성적 등급 | 95점 → A등급 | 정상 |
| `switch` 월 출력 | `break`로 case 탈출 | 정상 |
| `for`/`while`/`do-while` | 홀짝 출력, 0~5 카운트, 0~3 반복 | 정상 |
| 메서드 호출 흐름 | main → methodA → methodB → 복귀 | 출력 순서 정상 |
| `Calculator` | 삼항 연산자로 min/max | 20 / 100 정상 |

## 정리

- 처음 측정한 숫자는 `if`의 비용이 아니었다. 이 환경의 `nanoTime()` 해상도(100ns)와 실행 순서 효과가 찍힌 값이었다. 블록 순서만 바꿔도 결과가 뒤집혔다.
- 조건이 하나뿐인 `if-else`는 조건을 어떻게 쓰든 비교가 한 번이다. 순서가 의미를 갖는 곳은 `&&`, `||`, `else if` 체인이고, 여기서는 오른쪽에 있는 메서드를 호출하느냐 마느냐 자체가 달라진다.
- "빠른 쪽" 코드가 다른 결과를 내고 있었다. 성능 비교 전에 두 코드가 같은 결과를 내는지부터 확인해야 한다.

## 더 학습하면 좋은 개념

- **JMH (Java Microbenchmark Harness)**: 워밍업, JIT 최적화, 죽은 코드 제거를 고려해서 나노초 단위 코드를 재는 OpenJDK 공식 도구다. `nanoTime()` 두 번으로는 이번처럼 측정 순서가 결과를 좌우한다.
- **JIT 컴파일과 워밍업**: 같은 코드라도 처음 몇 번은 인터프리터로 실행되다가 나중에 기계어로 바뀐다. 먼저 실행된 쪽이 느리게 찍히는 이유를 이해하는 출발점이다.
- **분기 예측 (branch prediction)**: CPU 수준에서 "자주 참인 조건"이 의미를 갖는 건 비교 횟수보다 분기 예측 쪽이다. 예측이 잘 맞는 데이터와 무작위 데이터의 차이를 JMH로 재 보면 좋다.
- **경곗값 분석 (boundary value analysis)**: 64/65처럼 조건이 바뀌는 지점 양쪽을 테스트하는 기법이다. 할인율 버그 같은 실수를 잡는다.

## 참고 자료

- [JLS 21 §15.23 Conditional-And Operator &&](https://docs.oracle.com/javase/specs/jls/se21/html/jls-15.html#jls-15.23)
- [JLS 21 §15.24 Conditional-Or Operator \|\|](https://docs.oracle.com/javase/specs/jls/se21/html/jls-15.html#jls-15.24)
- [JLS 21 §15.22.2 Boolean Logical Operators &, ^, and \|](https://docs.oracle.com/javase/specs/jls/se21/html/jls-15.html#jls-15.22.2)
- [Java SE 21 API - System.nanoTime()](https://docs.oracle.com/en/java/javase/21/docs/api/java.base/java/lang/System.html#nanoTime())
- [OpenJDK JMH](https://github.com/openjdk/jmh)
