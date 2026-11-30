---
layout: post
title: "? super Bunny인데 왜 Rabbit으로 꺼내질까: 제네릭 와일드카드와 컬렉션"
date: 2026-10-08 10:19:00 +0900
description: "Rabbit → Bunny → DrunkenBunny 계층으로 제네릭 상한 제한과 와일드카드(PECS)를 배우고, List/Set/Map을 실습했다. List<? super Bunny>에서는 Object로만 꺼낼 수 있었는데, RabbitFarm<? super Bunny>에서는 getAnimal().cry()가 그대로 컴파일됐다. 클래스 선언의 T extends Rabbit이 와일드카드와 합쳐진 결과였다. 타입 인자 없이 쓴 raw List가 읽는 순간 ClassCastException을 내는 것, HashSet이 넣은 순서를 지키지 않는 것까지 실행해서 확인했다."
categories: [Exploration]
tags: [java, generic, wildcard, collection]
---

## 들어가며

자바 수업 넷째 주는 제네릭과 컬렉션이었다. 제네릭 실습은 토끼 계층으로 진행했다.

```text
Animal(interface) ← Mammal ← Rabbit ← Bunny ← DrunkenBunny
                  ← Reptile ← Snake
```

와일드카드 실습을 다시 보다가 이상한 점을 발견했다. 같은 `? super Bunny`인데 한쪽에서는 `Object`로만 꺼낼 수 있고, 다른 쪽에서는 `cry()`를 바로 호출할 수 있었다. 그 이유를 따라가며 제네릭과 컬렉션을 정리했다.

## 제네릭: 타입 검사를 컴파일 시점으로 당기기

```java
public class GenericTest<T> {
    private T value;
    public void setValue(T value) { this.value = value; }
    public T getValue() { return value; }
}
```

```java
GenericTest<String> gt2 = new GenericTest<>();
gt2.setValue("문자열");
// gt2.setValue(1);          ← 컴파일 에러
```

`<String>`을 지정하면 `T`가 전부 `String`이 된다. 다른 타입을 넣으려 하면 **실행 전에** 컴파일러가 막는다. 실습 첫 줄은 타입 인자 없이 쓴 경우였다.

```java
GenericTest gt = new GenericTest();   // <> 없음
gt.setValue(1);
gt.setValue("안녕하세요.");          // 둘 다 통과
```

타입 인자를 빼고 쓰는 걸 **raw 타입**이라고 한다. 제네릭이 없던 시절 코드와 호환하려고 남겨 둔 것이라 검사가 꺼진다. 컬렉션 실습 첫 코드도 raw 타입이었다.

```java
List list = new ArrayList();
list.add("apple");
list.add(1);
list.add(1.1);
```

넣을 때는 아무 문제가 없다. 문제는 꺼낼 때 드러난다(실험용 코드).

```java
List raw = new ArrayList();
raw.add("apple");
raw.add(1);
for (Object o : raw) {
    String s = (String) o;
    System.out.println("꺼냄: " + s);
}
```

```text
꺼냄: apple
ClassCastException
```

넣는 시점에는 조용하다가, 다른 곳에서 읽는 순간 터진다. 에러가 난 줄과 잘못 넣은 줄이 멀리 떨어져 있으니 원인을 찾기 어렵다. `List<String>`이었다면 `add(1)` 줄에서 컴파일 에러가 났을 것이다.

## 상한 제한: `T extends Rabbit`

```java
public class RabbitFarm<T extends Rabbit> {
    private T animal;
    public T getAnimal() { return animal; }
    ...
}
```

`T extends Rabbit`이면 `T`에는 `Rabbit`이나 그 자식만 올 수 있다. `RabbitFarm<Mammal>`, `RabbitFarm<Snake>`는 컴파일 에러다. 대신 `getAnimal()`이 돌려주는 건 최소한 `Rabbit`이라는 보장이 생긴다. 그래서 농장 안에서 `getAnimal().cry()`를 쓸 수 있다.

## 와일드카드: 메서드 매개변수에서 타입 범위 열기

`List<DrunkenBunny>`는 `List<Bunny>`의 자식이 아니다. `DrunkenBunny`가 `Bunny`의 자식이어도 그렇다. 그래서 `List<Bunny>`를 받는 메서드에는 `List<DrunkenBunny>`를 넘길 수 없다. 이걸 풀어 주는 게 와일드카드다.

```java
// 꺼내서 쓰기: Bunny 계열 리스트를 모두 받는다
static void allCry(List<? extends Bunny> bunnies) {
    for (Bunny bunny : bunnies) bunny.cry();     // 꺼내면 최소 Bunny
//  bunnies.add(new Bunny());                    // 넣기는 불가
}

// 집어넣기: Bunny와 그 부모 리스트에 모두 넣는다
static void addBunnies(List<? super Bunny> farm) {
    farm.add(new Bunny());                       // Bunny 넣기는 항상 안전
//  Bunny b = farm.get(0);                       // 꺼내면 타입을 알 수 없음
    Object o = farm.get(0);                      // Object로만
}
```

수업 메모의 정리는 **PECS(Producer Extends, Consumer Super)**였다. 데이터를 꺼내 주는 쪽은 `extends`, 받아 먹는 쪽은 `super`다.

| | `List<? extends Bunny>` | `List<? super Bunny>` |
|---|---|---|
| 받을 수 있는 리스트 | `List<Bunny>`, `List<DrunkenBunny>` | `List<Bunny>`, `List<Rabbit>`, `List<Object>` 등 |
| 꺼내면 | `Bunny`로 받을 수 있음 | **`Object`로만** |
| 넣기 | 불가 | `Bunny`(와 자식) 가능 |

`? super Bunny`로 받은 리스트는 실제로 `List<Rabbit>`일 수도, `List<Object>`일 수도 있다. 그래서 꺼낸 값의 타입은 `Object`라는 것밖에 모른다. 실행해 보니 꺼낸 객체의 실제 클래스는 `Rabbit`이었지만, 변수로는 `Object`로만 받을 수 있었다.

## 발견: `RabbitFarm<? super Bunny>`는 `Rabbit`으로 꺼내졌다

와일드카드 실습의 첫 버전 `WildcardFarm`에는 이런 메서드가 있었다.

```java
public void superType(RabbitFarm<? super Bunny> farm) {
    farm.getAnimal().cry();
}
```

위 표대로라면 `? super Bunny`에서 꺼낸 값은 `Object`다. `Object`에는 `cry()`가 없으니 컴파일 에러가 나야 한다. 그런데 이 코드는 컴파일되고 실행도 됐다.

```java
RabbitFarm<? super Bunny> farm = new RabbitFarm<Rabbit>(new Rabbit());
Rabbit r = farm.getAnimal();   // Rabbit으로 받아진다
r.cry();                       // 토끼가 웁니다.

List<? super Bunny> list = new ArrayList<Rabbit>(List.of(new Rabbit()));
Object o = list.get(0);        // 여기는 Object로만
```

차이는 **클래스 선언**에 있었다. `List<E>`의 `E`에는 제한이 없다. 반면 `RabbitFarm<T extends Rabbit>`은 `T`가 처음부터 `Rabbit` 이하로 묶여 있다. 컴파일러는 `? super Bunny`라는 와일드카드와 `T extends Rabbit`이라는 선언을 **둘 다** 고려한다.

```text
? super Bunny   → Bunny이거나 그 부모 (Bunny, Rabbit, Mammal, Object ...)
T extends Rabbit → Rabbit이거나 그 자식
둘 다 만족       → Bunny 또는 Rabbit
→ 무엇이든 최소한 Rabbit이다 → getAnimal()은 Rabbit으로 받을 수 있다
```

그래서 `RabbitFarm<Mammal>`은 애초에 만들 수 없고, `? super Bunny`로 받을 수 있는 실제 농장은 `RabbitFarm<Bunny>`와 `RabbitFarm<Rabbit>` 둘뿐이다. 와일드카드의 의미는 와일드카드만 보고 정해지지 않는다. **타입 매개변수 선언의 제한과 합쳐서** 정해진다.

## 컬렉션: List, Set, Map

```java
List<BookDTO> bookList = new ArrayList<>();   // 순서 O, 중복 O
Set<String> hset = new HashSet<>();           // 순서 X, 중복 X
Map<String, String> map2 = new HashMap<>();   // key-value, key 중복 X
```

변수 타입은 인터페이스(`List`)로, 객체는 구현체(`ArrayList`)로 만든다. 다형성 수업에서 본 그대로다. 나중에 `LinkedList`로 바꿔도 변수 타입을 쓰는 코드는 그대로 둘 수 있다.

Set 실습을 다시 실행해 보니 "순서가 없다"가 어떤 뜻인지 보였다.

```java
// 넣은 순서: java, db, servlet, spring, jpa, jpa
```

```text
HashSet       = [spring, java, servlet, jpa, db]
LinkedHashSet = [java, db, servlet, spring, jpa]
```

`HashSet`은 중복된 `jpa`를 하나로 줄였고, 출력 순서는 넣은 순서와 상관없었다. 해시값으로 자리를 정하기 때문이다. 넣은 순서가 필요하면 `LinkedHashSet`, 정렬이 필요하면 `TreeSet`을 쓴다. Map도 마찬가지로 `HashMap`, `LinkedHashMap`, `TreeMap`이 있다.

`TreeSet` 로또 실습은 `while (lotto.size() < 7)`로 숫자를 뽑지만 출력문이 없어서 실행해도 아무것도 나오지 않았다. 또 로또 본번호는 6개라서 7개를 뽑으면 보너스 번호까지 정렬된 한 묶음에 섞인다. 보너스 번호를 따로 다루려면 6개를 먼저 뽑고 하나를 따로 뽑아야 한다.

## 정리

- 제네릭은 타입 검사를 컴파일 시점으로 당긴다. 타입 인자를 뺀 raw 타입은 검사가 꺼져서, 잘못 넣은 값이 꺼내는 순간 `ClassCastException`으로 드러난다.
- `T extends Rabbit`은 들어올 타입을 제한하고, 그 대신 꺼낼 때 `Rabbit`임을 보장한다.
- 와일드카드는 PECS로 기억한다. 꺼낼 땐 `? extends`, 넣을 땐 `? super`. `List<? super Bunny>`에서 꺼낸 값은 `Object`다.
- 하지만 클래스가 `T extends Rabbit`으로 선언돼 있으면 `? super Bunny`도 `Rabbit`으로 꺼내진다. 와일드카드와 선언의 제한이 합쳐지기 때문이다.
- `HashSet`/`HashMap`은 순서를 보장하지 않는다. 넣은 순서는 `Linked...`, 정렬은 `Tree...`.

## 더 학습하면 좋은 개념

- **타입 소거(Type Erasure)** — 제네릭 정보는 컴파일 후 지워진다. raw 타입이 왜 존재하는지, 왜 `new T()`나 `T[]`를 못 만드는지 설명해 준다.
- **`Collections.sort`와 `Comparator`** — `BookDTO`를 가격순으로 정렬하려면 `Comparator.comparingInt(BookDTO::getPrice)`가 필요하다. 실습 주석의 "가격 오름차순 정렬" 과제의 다음 단계다.
- **`equals`/`hashCode`와 `HashSet`** — 직접 만든 객체를 `HashSet`에 넣으면 같은 내용이어도 중복으로 걸러지지 않는다. 두 메서드가 해시 컬렉션에서 어떻게 쓰이는지 알아야 한다.
- **불변 컬렉션(`List.of`, `Map.of`)** — 실험 코드에서 쓴 `List.of(...)`는 수정할 수 없는 리스트를 만든다. 캡슐화 글의 "불변"과 이어지는 주제다.

## 참고 자료

- [The Java Tutorials - Generics](https://docs.oracle.com/javase/tutorial/java/generics/index.html)
- [The Java Tutorials - Wildcards / Guidelines for Wildcard Use](https://docs.oracle.com/javase/tutorial/java/generics/wildcardGuidelines.html)
- [The Java Tutorials - Raw Types](https://docs.oracle.com/javase/tutorial/java/generics/rawTypes.html)
- [Java Language Specification - Capture Conversion (5.1.10)](https://docs.oracle.com/javase/specs/jls/se21/html/jls-5.html#jls-5.1.10)
- [The Java Tutorials - Collections: Set Implementations](https://docs.oracle.com/javase/tutorial/collections/implementations/set.html)
