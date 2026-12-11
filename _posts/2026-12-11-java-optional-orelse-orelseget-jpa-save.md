---
layout: post
title: "orElse와 orElseGet, 성능이 아니라 부작용의 문제였다: JPA save로 세 가지를 재 보기"
date: 2026-12-11 09:10:00 +0900
description: "방문 기록을 찾고 없으면 새로 저장하는 코드에 orElseGet을 썼다. 흔히 orElseGet은 '불필요한 객체 생성을 줄이는 성능 최적화'로 설명되는데, 정말 그런지 orElse(save), orElse(new) 후 조건부 save, orElseGet(save) 세 가지를 Hibernate 통계와 응답 시간으로 재 봤다. 응답 시간 차이는 없었고, 차이는 고유 키 위반으로 실패하느냐였다."
categories: [Exploration]
tags: [java, optional, jpa, lazy-evaluation, hibernate]
mermaid: true
---

## 들어가며

뷰티샵 고객관리 서비스 Keepsy에는 예약을 "마감"하면 방문 기록이 만들어지는 흐름이 있다. 같은 고객이 같은 날 예약을 두 개 했다면 방문은 하나여야 해서, DB에 고유 키를 걸어 두었다.

```sql
UNIQUE KEY uk_visit_customer_date (customer_id, visit_date)
```

그래서 마감 코드는 "그 날 방문이 있으면 그걸 쓰고, 없으면 새로 저장"한다.

```java
visit = visits.findByShopIdAndCustomerIdAndVisitDate(shopId, customerId, date)
        .orElseGet(() -> visits.save(Visit.fromReservation(shopId, customerId, date)));
```

처음 커밋부터 `orElseGet`이었는데, 나중에 발표 준비를 하면서 이 줄을 설명하려니 막혔다. "`orElseGet`이 더 효율적이라서"라고 말하려 했는데, **얼마나** 효율적인지는 한 번도 재 본 적이 없었다.

## 흥미로운 지점: 인자는 먼저 계산된다

`Optional.orElse(T other)`와 `orElseGet(Supplier<? extends T> supplier)`의 차이는 Javadoc에 그대로 나온다.

| 메서드 | 받는 것 | 대체값이 계산되는 때 |
| --- | --- | --- |
| `orElse(T other)` | 값 | `orElse`를 부르기 **전에** (Java는 메서드 인자를 먼저 평가한다) |
| `orElseGet(Supplier)` | 값을 만드는 함수 | `Optional`이 비어 있을 때만 |

그래서 이렇게 쓰면,

```java
// 예시 코드 (실험용)
visit = visits.findBy...(...)
        .orElse(visits.save(Visit.fromReservation(...)));
```

방문이 이미 있든 없든 `save`가 **항상** 실행된다. 보통은 "쓸데없는 객체를 하나 더 만드니까 성능에 안 좋다"로 설명하는데, 여기서는 `save`가 DB에 INSERT를 보내는 부작용이 있는 호출이다. 성능 문제가 아니라 다른 문제가 생길 것 같았다.

## 실험

세 가지 코드를 비교했다.

| | 코드 | 의도 |
| --- | --- | --- |
| A | `orElse(visits.save(new Visit(...)))` | 흔히 하는 실수 |
| B | `orElse(new Visit(...))` 후 새 객체일 때만 `save` | 즉시 평가지만 부작용은 조건부로 |
| C | `orElseGet(() -> visits.save(new Visit(...)))` | 현재 코드 |

측정은 로컬 테스트 DB에서 Hibernate 통계(`Statistics`)로 실행된 SQL 수를 세고, 객체 생성과 `save` 호출 횟수를 함께 기록했다. `Visit`의 ID는 `GenerationType.IDENTITY`라서 `save`를 부르는 순간 INSERT가 바로 나간다.

```mermaid
flowchart TD
    S[마감 요청] --> F[SELECT: 같은 고객 · 같은 날 방문 조회]
    F --> Q{방문이 있는가?}
    Q -->|있음| A1[A: 그래도 save 실행 → INSERT → 고유 키 위반]
    Q -->|있음| B1[B: new 객체만 만들고 버림]
    Q -->|있음| C1[C: Supplier를 부르지 않음]
    Q -->|없음| N[A · B · C 모두 new + save → INSERT]
```

### 결과 1: 방문이 이미 있을 때 (같은 날 두 번째 예약)

| | 만든 객체 | save 호출 | SQL | 결과 |
| --- | --- | --- | --- | --- |
| A `orElse(save)` | 1 | 1 | 2 (SELECT + INSERT) | **고유 키 위반으로 실패** |
| B `orElse(new)` + 조건부 save | 1 | 0 | 1 | 성공 |
| C `orElseGet(save)` | 0 | 0 | 1 | 성공 |

### 결과 2: 방문이 없을 때 (그 날 첫 예약)

세 가지 모두 객체 1 · save 1 · SQL 2(SELECT + INSERT)로 같았다.

### 결과 3: B와 C의 응답 시간

"객체 하나 덜 만드는" B와 C의 차이를 보려고, 방문이 있는 상황으로 1,000회 실행한 중앙값을 세 번 쟀다.

| 라운드 | B (ms) | C (ms) |
| --- | --- | --- |
| 1 | 3.94 | 3.42 |
| 2 | 2.93 | 2.93 |
| 3 | 2.82 | 2.74 |

라운드마다 순서가 바뀔 정도로 **일관된 차이가 없었다.** SELECT 한 번이 수 ms인데 작은 객체 하나 만드는 비용은 그 안에 묻힌다.

## 핵심 원리: 차이는 "언제 계산되느냐"에서 나온다

정리하면 이 코드에서 `orElseGet`이 중요한 이유는 성능이 아니었다.

- A가 틀린 이유: 대체값 계산에 **DB 쓰기라는 부작용**이 있는데, 그 계산이 조건과 상관없이 먼저 일어났다. 고유 키가 없었다면 실패하지 않고 조용히 중복 방문이 쌓였을 것이다.
- B는 맞는 코드다. 다만 "새 객체인지 확인하고 저장"하는 조건을 하나 더 써야 하고, 다음 사람이 `orElse`를 보고 `save`를 안에 넣어 A로 바꿀 여지가 있다.
- C는 "없을 때만 만들고 저장한다"는 의도가 코드 한 줄에 그대로 드러난다.

결국 판단 기준은 "어느 쪽이 빠른가"가 아니라 **"대체값을 만드는 일에 부작용이나 비싼 비용이 있는가"**였다. 상수나 이미 만들어 둔 값이면 `orElse`로 충분하고, 메서드 호출 · DB 접근 · 예외를 던질 수 있는 작업이면 `orElseGet`이다.

## 기존 지식과 연결

전에 [static 지연 초기화 싱글톤과 경쟁 상태]({{ site.baseurl }}/posts/java-static-lazy-singleton-race/)를 정리할 때도 "필요할 때 만든다"는 같은 아이디어를 다뤘다. 그때는 지연 초기화가 동시성 문제를 만드는 쪽이었고, 이번에는 지연 평가가 문제를 막는 쪽이었다. 같은 도구라도 상황에 따라 이유가 달라진다.

또 하나, 이 코드는 `orElseGet`만으로 동시성까지 해결하지는 않는다. 두 요청이 동시에 "없음"을 보고 둘 다 INSERT하면 결국 고유 키가 막아 준다. 실제 코드에서는 마감 전에 고객 행을 잠가(`lockForClosing`) 같은 고객의 마감이 동시에 진행되지 않게 했고, 고유 키는 마지막 방어선으로 남겨 두었다.

## 활용 · 발전 방향

- 리뷰할 때 `orElse(` 안에 메서드 호출이 있으면 그 메서드에 부작용이 있는지 본다.
- "find-or-create"를 DB 수준에서 한 번에 하는 방법(`INSERT ... ON DUPLICATE KEY UPDATE`)도 있다. 대신 JPA 엔티티 상태 관리와 맞추기 번거로워서, 이 프로젝트에서는 잠금 + `orElseGet` + 고유 키 조합을 유지했다.
- 발표에서는 이 실험을 "좋은 기술보다 적합한 기술"이라는 제목으로 소개했다. 측정해 보니 근거가 바뀌었다는 것 자체가 가장 전하고 싶은 내용이었다.

## 더 학습하면 좋은 개념

- **지연 평가(lazy evaluation)와 `Supplier`** — `Stream`, `Optional`, 로깅 API(`logger.debug(() -> ...)`)가 같은 이유로 함수를 받는다.
- **JPA ID 생성 전략과 쓰기 지연** — `IDENTITY`는 `persist` 때 바로 INSERT하고, `SEQUENCE`는 flush까지 미룰 수 있다. 이번 실험 결과가 전략에 따라 어떻게 달라질지 이어서 볼 만하다.
- **비관적 잠금 (`SELECT ... FOR UPDATE`)** — find-or-create에서 동시 요청을 줄 세우는 방법.
- **JMH** — 이번처럼 단순 반복으로 잰 마이크로 벤치마크는 JIT · GC 영향을 받는다. 더 정확히 비교하려면 필요한 도구다.

## 참고 자료

- [Java SE 21 API - Optional](https://docs.oracle.com/en/java/javase/21/docs/api/java.base/java/util/Optional.html)
- [Java Language Specification - 15.12.4 Run-Time Evaluation of Method Invocation](https://docs.oracle.com/javase/specs/jls/se21/html/jls-15.html#jls-15.12.4)
- [Spring Data JPA Reference - Persisting Entities](https://docs.spring.io/spring-data/jpa/reference/jpa/entity-persistence.html)
