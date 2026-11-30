---
layout: post
title: "trim()을 불렀는데 공백이 그대로였다: 캡슐화한 Monster와 아예 못 바꾸는 String"
date: 2026-10-06 10:08:00 +0900
description: "객체 수업 첫 주에 String 메서드와 캡슐화를 배웠다. 실습 코드를 다시 돌려 보니 trimStr.trim()을 호출했는데 출력에는 공백이 그대로였다. String은 자기 값을 바꾸지 않고 새 문자열을 돌려주기 때문이다. 같은 주에 Monster의 hp를 setter와 private으로 지킨 캡슐화 실습과 나란히 놓고, '값을 바꾸는 방법을 메서드로 제한하는 것'과 '아예 바꿀 수 없게 만드는 것'의 차이를 정리했다."
categories: [Exploration]
tags: [java, encapsulation, string, immutable]
---

## 들어가며

자바 객체 수업 첫 주는 `String`과 배열로 시작해서, 직접 클래스를 만들고 **캡슐화**까지 갔다. 정리하면서 실습 코드를 다시 실행했는데 첫 파일부터 출력이 이상했다.

```java
String trimStr = " # java #  ";
trimStr.trim();
System.out.println(trimStr);
```

```text
 # java #  
```

`trim()`은 앞뒤 공백을 없애는 메서드다. 그런데 공백이 그대로 남아 있다. 이 한 줄을 따라가다 보니, 같은 주에 배운 캡슐화와 같은 질문으로 이어졌다. **객체의 값은 누가, 어떻게 바꿀 수 있어야 하나?**

## `trim()`은 자기 자신을 바꾸지 않는다

`String`의 메서드는 원본을 고치지 않는다. 결과를 담은 **새 `String`**을 만들어서 돌려준다. 위 코드는 돌려받은 새 문자열을 아무 데도 담지 않고 버렸다. 그래서 `trimStr`은 처음 그대로다.

```java
String t = " # java #  ";
String trimmed = t.trim();

System.out.println("t=[" + t + "]");
System.out.println("trimmed=[" + trimmed + "]");
System.out.println("same object? " + (t == trimmed));
```

```text
t=[ # java #  ]
trimmed=[# java #]
same object? false
```

`t`는 그대로고, `trimmed`는 공백이 빠진 **다른 객체**다. 의도대로 쓰려면 `trimStr = trimStr.trim();`처럼 다시 담아야 한다. `toUpperCase()`, `replace()`, `substring()`도 전부 같은 방식이다.

`String`에는 내용을 바꾸는 메서드가 아예 없다. 이걸 **불변(immutable)** 객체라고 한다. 같은 주에 배운 문자열 비교도 이 성질과 연결된다.

```java
String s1 = "java";
String s2 = new String("java");
String s3 = "java";
```

```text
s1 == s3 : true
s1 == s2 : false
s1.equals(s2) : true
```

리터럴 `"java"`는 JVM이 **문자열 풀**에 하나만 만들어 두고 같이 쓴다. 그래서 `s1`과 `s3`는 같은 객체다. `new String`은 수업 메모대로 "항상 새로운 공간을 만든다". 그래서 `s2`는 내용만 같은 다른 객체다. 같은 객체를 여러 변수가 공유해도 안전한 이유가 바로 불변이다. 누가 `s1`을 통해 내용을 바꿀 방법이 없으니, `s3`를 쓰는 쪽이 피해 볼 일도 없다.

## 캡슐화: 바꾸는 길을 메서드 하나로 좁히기

같은 주의 캡슐화 실습은 `Monster` 클래스를 세 번 고쳐 가는 구성이었다.

### 문제 1: 아무 값이나 들어간다

```java
public class Monster {
    String name;
    int hp;
}

monster2.hp = 200;      // 검증 없이 대입
```

필드가 열려 있으면 어느 코드든 `hp`에 아무 값이나 넣을 수 있다. 그래서 "hp는 0 이상"이라는 규칙을 지키는 메서드 `setHp()`를 만들었다.

```java
public void setHp(int hp) {
    if (hp > 0) {
        this.hp = hp;
    } else {
        System.out.println("삐빅... 오류 발생 잘못된 값이 탐지되어 hp를 0으로 강제합니다.");
        this.hp = 0;
    }
}
```

### 문제 2: 필드 이름을 바꾸면 쓰는 곳이 전부 깨진다

요구사항이 바뀌어 `name` 필드를 `kinds`로 바꿨다. 그러자 `monster.name = ...`을 쓰던 `Application`에서 컴파일 에러가 줄줄이 났다. 필드에 직접 접근하는 코드는 **필드 이름과 타입**에 묶인다.

### 문제 3: 메서드를 만들어도 뒷문이 열려 있다

`setName()`, `setHp()`, `getInfo()`를 만들고 `Application`이 메서드만 쓰도록 바꿨다. 이제 필드 이름을 바꿔도 `Monster` 안만 고치면 된다. 그런데 수업 코드 마지막 줄이 이랬다.

```java
monster3.setHp(-300);          // setHp가 0으로 막아 줌
monster3.hp = -5500;           // 그런데 필드에 직접 대입하면?
System.out.println("monster3.getInfo() = " + monster3.getInfo());
```

```text
삐빅... 오류 발생 잘못된 값이 탐지되어 hp를 0으로 강제합니다.
monster3.getInfo() = 몬스터의 이름은 갸라도스 이고,체력은 -5500 입니다!
```

`setHp()`가 막아 준 바로 다음 줄에서 `-5500`이 들어갔다. 검증하는 정문을 만들었어도 **필드라는 뒷문**이 열려 있으면 규칙은 지켜지지 않는다.

### 해결: `private`으로 뒷문을 닫는다

```java
public class Monster {
    private String kinds;
    private int hp;
    // setHp(), setName(), getInfo() 는 그대로
}
```

이제 `monster3.hp = -5500;`은 컴파일 에러다. `hp`를 바꾸는 길은 `setHp()` 하나뿐이고, 그 길에는 검증이 있다. 캡슐화의 핵심은 getter/setter를 만드는 게 아니었다. **값을 바꾸는 경로를 규칙이 있는 메서드 하나로 좁히는 것**이었다.

## Monster와 String은 같은 질문에 다르게 답했다

| | `Monster` (캡슐화) | `String` (불변) |
|---|---|---|
| 필드 | `private` | `private final` |
| 값을 바꾸는 방법 | 검증하는 setter로만 | **없음** |
| "바꾼다"의 의미 | 같은 객체의 상태가 바뀐다 | 새 객체를 만들어 돌려준다 |
| 여러 곳에서 공유하면 | 한쪽 변경이 다른 쪽에 보인다 | 공유해도 안전하다 |

둘 다 "아무나 마음대로 바꾸지 못하게"라는 같은 목표에서 출발한다. `Monster`는 **규칙 있는 문 하나만** 남겼고, `String`은 **문을 아예 없앴다.** 그래서 `String`을 쓸 때는 "이 메서드가 나를 바꾸나, 새 걸 주나?"를 먼저 생각해야 한다. `trim()`을 부르고 결과를 버린 첫 실습 코드는, `String`을 `Monster`처럼 "메서드를 부르면 내 상태가 바뀌는 객체"로 착각한 것이었다.

## 덤: 쓰이지 않는 객체

`problem3/Monster`의 `setName()`에는 이런 줄이 있었다.

```java
public void setName(String name) {
    Monster monster1 = new Monster();   // 새 몬스터를 만들고
    monster1.kinds = name;              // 거기에 이름을 넣고 버림
    this.kinds = name;                  // 실제로 쓰이는 건 이 줄
}
```

`this`가 무엇인지 헷갈리던 시점에 남은 흔적 같다. 메서드가 호출될 때마다 쓰이지 않는 `Monster` 객체가 하나씩 생겼다가 버려진다. 자기 자신의 필드를 바꿀 때는 `this.kinds = name;` 한 줄이면 된다. `this`는 "지금 이 메서드를 호출한 그 객체"다.

## 정리

- `String`은 불변이다. `trim()` 같은 메서드는 원본을 바꾸지 않고 새 `String`을 돌려준다. 결과를 다시 담지 않으면 아무 일도 일어나지 않은 것과 같다.
- 리터럴 문자열은 풀에서 공유되고(`==` 가 `true`), `new String`은 새 객체를 만든다. 내용 비교는 항상 `equals()`로 한다.
- 캡슐화는 필드를 `private`으로 닫고, 값을 바꾸는 경로를 검증이 있는 메서드로 좁히는 것이다. 메서드만 만들고 필드를 열어 두면 규칙은 우회된다.
- 같은 목표("마음대로 못 바꾸게")에 캡슐화는 "규칙 있는 문 하나", 불변은 "문 없음"으로 답한다.

## 더 학습하면 좋은 개념

- **`StringBuilder`** — 반복문 안에서 문자열을 계속 이어 붙이면 불변 때문에 매번 새 객체가 생긴다. 내용을 바꿀 수 있는 `StringBuilder`가 그 상황을 위한 짝이다.
- **불변 클래스 만들기와 `record`** — `private final` 필드, setter 없음, 방어적 복사. Java 16의 `record`는 이걸 한 줄로 만들어 준다. DTO를 불변으로 만들면 어떤 점이 좋은지 이어서 볼 만하다.
- **방어적 복사** — `Member`의 `hobby` 같은 배열 필드는 `private`이어도 getter가 배열을 그대로 돌려주면 밖에서 내용을 바꿀 수 있다. 캡슐화의 또 다른 뒷문이다.
- **문자열 풀과 `intern()`** — 리터럴이 왜 공유되는지, 런타임에 만든 문자열은 어떻게 풀에 넣는지 알아 두면 `==` 비교가 왜 위험한지 더 분명해진다.

## 참고 자료

- [Java SE 21 API - String](https://docs.oracle.com/en/java/javase/21/docs/api/java.base/java/lang/String.html)
- [The Java Tutorials - Controlling Access to Members of a Class](https://docs.oracle.com/javase/tutorial/java/javaOO/accesscontrol.html)
- [The Java Tutorials - Immutable Objects](https://docs.oracle.com/javase/tutorial/essential/concurrency/immutable.html)
- [Java Language Specification - String Literals (3.10.5)](https://docs.oracle.com/javase/specs/jls/se21/html/jls-3.html#jls-3.10.5)
