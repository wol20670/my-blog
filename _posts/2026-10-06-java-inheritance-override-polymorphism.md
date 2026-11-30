---
layout: post
title: "경찰차는 달리는데 isRunning()은 false였다: 상속, 오버라이딩, 다형성"
date: 2026-10-06 14:51:00 +0900
description: "Car를 상속한 CapsCar, Animal을 상속한 Raccoon과 Koala로 상속, 오버라이딩, 다형성, 인터페이스를 배웠다. 실행해 보니 CapsCar는 run()을 오버라이드하며 super.run()을 주석 처리해서, 달리고 있다고 출력하면서도 부모의 isRunning()은 false였다. soundHorn()까지 오버라이드해서 드러나지 않았을 뿐이었다. 부모 타입 변수를 자식으로 캐스팅할 때의 ClassCastException과, Java 8 이후 인터페이스의 default 메서드까지 정리했다."
categories: [Exploration]
tags: [java, inheritance, override, polymorphism, interface]
---

## 들어가며

캡슐화와 static 다음은 상속과 다형성이었다. 자동차(`Car`)를 상속한 경찰차(`CapsCar`), 동물(`Animal`)을 상속한 너구리(`Raccoon`)와 코알라(`Koala`)로 실습했다.

실습 때는 각 클래스가 자기 메시지를 잘 출력하는 걸 보고 넘어갔다. 정리하면서 **부모가 가진 상태**까지 같이 출력해 봤더니, 경찰차가 "달립니다"라고 말하면서도 부모 입장에서는 멈춰 있었다.

## 상속: 생성자는 부모부터

```java
public class Car {
    private boolean runningStatus;

    public Car() { System.out.println("Car 클래스의 기본생성자 호출됨..."); }

    public void run() {
        runningStatus = true;
        System.out.println("자동차가 달려갑니다~~~~~~");
    }
    public boolean isRunning() { return runningStatus; }

    public void soundHorn() {
        if (isRunning()) System.out.println("빵~~~~~~~~빵!!");
        else System.out.println("주행 중이 아니여서 경적을 울릴 수 없습니다.");
    }
    public void stop() { runningStatus = false; ... }
}
```

```java
public class CapsCar extends Car {
    public CapsCar() { System.out.println("CapsCar의 기본 생성자 호출됨.."); }

    @Override
    public void run() {
//        super.run();
        System.out.println("경찰차는 삐용삐용하면서 달립니다!");
    }

    @Override
    public void soundHorn() {
//        super.soundHorn();
        System.out.println("삐용~~~~~~~~~~~");
    }

    public void 무전하기() { System.out.println("치지..치지직"); }
}
```

`new CapsCar()`를 실행하면 출력 순서는 이렇다.

```text
Car 클래스의 기본생성자 호출됨...
CapsCar의 기본 생성자 호출됨..
```

`CapsCar` 생성자에 아무것도 안 썼어도 컴파일러가 맨 앞에 `super();`를 넣는다. 자식 객체 안에는 부모 부분이 들어 있고, 그 부분을 먼저 초기화해야 하기 때문이다.

## 발견: `run()`을 바꿨더니 부모의 상태가 멈췄다

`CapsCar`의 `run()`은 `super.run()`을 주석으로 막고 메시지만 출력한다. 그러면 부모의 `run()`에 있던 `runningStatus = true;`도 실행되지 않는다. 확인해 봤다.

```java
CapsCar caps = new CapsCar();
caps.run();
System.out.println("CapsCar.run() 후 isRunning() = " + caps.isRunning());
```

```text
경찰차는 삐용삐용하면서 달립니다!
CapsCar.run() 후 isRunning() = false
```

경찰차는 "달립니다"라고 출력했는데 `isRunning()`은 `false`다. `runningStatus`는 `Car`의 `private` 필드라서 `CapsCar`가 직접 바꿀 수도 없다. 그 값을 바꾸는 유일한 길이 `super.run()`이었는데 그 길을 막았다.

실습에서 이게 안 보인 이유는 `soundHorn()`까지 오버라이드했기 때문이다. 경찰차의 경적은 `isRunning()`을 보지 않고 무조건 "삐용~"을 출력한다. 비교하려고 `run()`만 똑같이 오버라이드하고 `soundHorn()`은 부모 것을 그대로 쓰는 차를 만들어 봤다(실험용 코드).

```java
static class TaxiCar extends Car {
    @Override public void run() { System.out.println("택시가 달립니다!"); }
}

TaxiCar taxi = new TaxiCar();
taxi.run();
taxi.soundHorn();
```

```text
택시가 달립니다!
주행 중이 아니여서 경적을 울릴 수 없습니다.
```

달리고 있다고 말한 바로 다음 줄에서, 부모의 경적은 "주행 중이 아니다"라고 판단한다. 부모의 메서드들은 "`run()`을 부르면 `runningStatus`가 `true`가 된다"는 **약속** 위에서 짜여 있다. 오버라이드가 그 약속을 지키지 않으면 부모의 다른 메서드가 틀린 판단을 한다.

그래서 부모의 동작에 **덧붙이고** 싶을 때는 `super.run()`을 먼저 호출한다.

```java
@Override
public void run() {
    super.run();                                       // 부모의 상태 변경은 그대로
    System.out.println("경찰차는 삐용삐용하면서 달립니다!");   // 내 동작을 추가
}
```

수업 메모에는 오버라이드가 "자식 클래스에서는 다르게 동작해야 하는 메서드만 재정의한다"고 적혀 있다. 여기에 한 줄을 더 붙이고 싶다. **다르게 동작하더라도, 부모가 기대하는 상태 변화는 지켜야 한다.**

## 다형성: 부모 타입으로 자식을 다루기

```java
Animal a1 = new Raccoon();
a1.bark();                 // 너굴너굴!  ← 실제 객체(Raccoon)의 메서드
((Raccoon) a1).bite();     // 자식 고유 기능은 캐스팅해야 쓸 수 있다
```

변수 타입은 `Animal`이지만 `bark()`를 부르면 `Raccoon`이 오버라이드한 메서드가 실행된다. 수업 메모의 표현대로 **동적 바인딩**이다. 컴파일할 때는 `Animal`에 `bark()`가 있는지만 확인하고, 실제 어떤 메서드를 실행할지는 런타임에 객체를 보고 정한다.

`bite()`는 `Animal`에 없으니 `Raccoon`으로 캐스팅해야 호출할 수 있다. 그런데 캐스팅은 컴파일러가 "믿고" 통과시켜 주는 것이다. 실제 객체가 `Raccoon`이 아니면 어떻게 될까?

```java
Animal a1 = new Koala();
((Raccoon) a1).bite();
```

```text
ClassCastException: class com.wanted.oop.d_polymorphism.Koala cannot be cast to class com.wanted.oop.d_polymorphism.Raccoon
```

컴파일은 통과하고 실행 중에 터진다. 캐스팅 전에 `instanceof`로 확인하면 안전하다. Java 16부터는 확인과 캐스팅을 한 번에 쓸 수 있다.

```java
if (a1 instanceof Raccoon r) {
    r.bite();
} else {
    System.out.println("a1은 Raccoon이 아님 → bite() 생략");
}
```

## 인터페이스: "할 수 있는 것"을 약속하기

```java
public interface Animal {
    void run();
    void eat();
    void bark();
}

public class Raccoon implements Animal { ... }
```

인터페이스는 구현 클래스가 **반드시 가져야 할 메서드**를 정한다. 수업 메모에서는 이걸 "Can-Do"라고 불렀다. 메모에는 이런 줄도 있었다.

```java
// 인터페이스는 구현부가 있는 메소드를 못 쓴다.
//    public void test() {}
```

저 줄 그대로는 컴파일 에러가 맞다. 하지만 "구현부가 있는 메서드를 못 쓴다"는 Java 7까지의 이야기다. Java 8부터는 `default`를 붙이면 인터페이스에도 구현부를 쓸 수 있다.

```java
interface Greeter {
    default void hello() { System.out.println("default 메서드 실행"); }
}

new Greeter(){}.hello();   // → default 메서드 실행
```

`default` 메서드는 인터페이스에 새 메서드를 추가할 때, 이미 그 인터페이스를 구현한 클래스들을 전부 고치지 않아도 되게 하려고 생겼다. `static` 메서드, Java 9부터는 `private` 메서드도 인터페이스에 쓸 수 있다. 생성자와 인스턴스 필드는 여전히 가질 수 없다. 그래서 상태는 클래스가, 약속은 인터페이스가 맡는다는 구분은 그대로다.

## 정리

- 자식 생성자는 맨 앞에서 부모 생성자(`super()`)를 먼저 호출한다.
- 오버라이드에서 `super.run()`을 빼면 부모 메서드가 하던 **상태 변경도 같이 빠진다.** 실제로 `CapsCar.run()` 후 `isRunning()`이 `false`였다.
- 부모의 다른 메서드가 그 상태를 믿고 있으면 틀린 판단을 한다. `soundHorn()`까지 오버라이드해서 가려졌을 뿐이다.
- 다형성의 메서드 호출은 실제 객체 기준이다(동적 바인딩). 자식 고유 기능은 캐스팅이 필요하고, 잘못 캐스팅하면 `ClassCastException`이 난다. `instanceof` 패턴 매칭으로 확인한다.
- 인터페이스도 Java 8부터 `default`, `static` 메서드로 구현부를 가질 수 있다. 상태(필드, 생성자)는 여전히 가질 수 없다.

## 더 학습하면 좋은 개념

- **리스코프 치환 원칙(LSP)** — "자식은 부모를 대신할 수 있어야 한다." 이번 `CapsCar`처럼 부모의 약속을 깨는 오버라이드가 왜 설계 문제인지에 대한 이름이다.
- **템플릿 메서드 패턴** — 부모가 흐름(`runningStatus = true` 같은 필수 단계)을 `final` 메서드로 고정하고, 자식은 정해진 지점만 바꾸게 하는 방식이다. `super` 호출을 잊을 여지를 없앤다.
- **상속보다 조합(Composition over Inheritance)** — 추상화 실습의 `CarRacer`는 `Car`를 상속하지 않고 필드로 가졌다. 언제 상속하고 언제 가지는지가 다음 고민이다.
- **sealed 클래스와 switch 패턴 매칭** — Java 17+에서 상속 가능한 자식을 제한하고, `instanceof` 대신 `switch`로 타입별 처리를 빠짐없이 쓰는 방법이다.

## 참고 자료

- [The Java Tutorials - Inheritance](https://docs.oracle.com/javase/tutorial/java/IandI/subclasses.html)
- [The Java Tutorials - Using the Keyword super](https://docs.oracle.com/javase/tutorial/java/IandI/super.html)
- [The Java Tutorials - Default Methods](https://docs.oracle.com/javase/tutorial/java/IandI/defaultmethods.html)
- [Java Language Specification - Pattern Matching for instanceof (15.20.2)](https://docs.oracle.com/javase/specs/jls/se21/html/jls-15.html#jls-15.20.2)
