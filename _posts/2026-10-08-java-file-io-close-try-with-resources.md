---
layout: post
title: "flush만 하고 닫지 않은 파일은 지워지지 않았다: FileWriter, FileReader와 try-with-resources"
date: 2026-10-08 16:25:00 +0900
description: "예외 처리 다음 시간에 FileWriter와 FileReader로 파일 입출력을 배웠다. 실습 코드는 flush()만 하고 close()는 하지 않았다. 실험해 보니 flush도 close도 하지 않으면 JVM이 끝난 뒤에도 파일이 0바이트였고, flush만 한 파일은 내용은 저장됐지만 Windows에서 삭제되지 않았다. 읽기만 한 FileReader도 닫지 않으면 파일을 붙잡고 있었다. try-with-resources로 바꾸자 두 문제가 함께 사라졌다."
categories: [Exploration]
tags: [java, file-io, try-catch, try-with-resources]
---

## 들어가며

[예외 처리 글]({{ site.baseurl }}/posts/java-exception-catch-by-type/)을 쓴 날 오후에 파일 입출력을 배웠다. 수업 메모의 첫 주석은 이랬다.

> File IO 관련 클래스들은 객체 생성시 예외를 반드시 처리하게 설정이 되어있다.

파일 입출력은 디스크, 권한, 경로처럼 **내 코드 밖의 상태**에 의존한다. 그래서 `IOException` 같은 checked 예외를 던지고, 컴파일러가 처리를 강제한다. 오전에 배운 예외 처리가 바로 쓰이는 단원이었다.

실습 코드는 동작했다. 입력한 문자열과 `"File Test"`가 파일에 저장되고, 다시 한 글자씩 읽혔다. 그런데 정리하면서 보니 열어 둔 파일을 **한 번도 닫지 않았다.**

## 실습 코드

```java
// 파일 쓰기
try {
    FileWriter writer = new FileWriter("output.txt");
    str1 = sc.next();
    writer.write(str1);
    writer.write("File Test");
    // 버퍼(연결통로)에 있는 데이터를 밀어서 디스크에 저장한다.
    writer.flush();
} catch (IOException e) {
    throw new RuntimeException(e);
}

// 파일 읽기
try {
    FileReader reader = new FileReader("output.txt");
    int data;
    while ((data = reader.read()) != -1) {
        System.out.println((char) data);
    }
} catch (FileNotFoundException e) {
    throw new RuntimeException(e);
} catch (IOException e) {
    throw new RuntimeException(e);
}
```

`hello`를 입력하고 실행하면 이렇게 나온다.

```text
h
e
l
l
o
F
i
l
e
 
T
e
s
t
```

`output.txt`에는 `helloFile Test`가 저장됐다. 입력값과 `"File Test"` 사이에 구분자가 없어서 붙어서 저장됐고, `println`으로 한 글자씩 출력하니 한 줄에 한 글자씩 나왔다. 여기까지는 의도한 동작이다.

`flush()`, `close()`가 각각 무슨 일을 하는지 보려고, 둘을 빼 가며 실험했다. 실행 환경은 Windows다.

## 실험 1: flush도 close도 안 하면

```java
FileWriter w1 = new FileWriter("no_flush.txt");
w1.write("hello");
// flush() 도 close() 도 없음
```

| 시점 | `no_flush.txt` 크기 |
|------|---------------------|
| `write()` 직후 | **0 바이트** |
| 프로그램 종료 후 | **0 바이트** |

`write()`는 디스크에 바로 쓰지 않는다. `FileWriter` 내부의 **버퍼**에 모아 둔다. 디스크 접근은 느리니, 모았다가 한 번에 쓰는 게 효율적이기 때문이다. 버퍼를 디스크로 밀어내는 게 `flush()`다. 그런데 프로그램이 끝날 때 JVM이 이 버퍼를 대신 비워 주지 않는다. 결국 `"hello"`는 디스크에 한 글자도 안 닿고 사라졌다. 수업 코드에 `flush()`가 있던 이유다.

## 실험 2: flush만 하면 (수업 코드와 같음)

```java
FileWriter w2 = new FileWriter("flush_only.txt");
w2.write("hello");
w2.flush();
System.out.println(new File("flush_only.txt").delete());
```

| 확인 | 결과 |
|------|------|
| 파일 크기 | 5 바이트 (내용은 저장됨) |
| 닫지 않은 채 삭제 시도 | **`false`** |

내용은 저장됐다. 하지만 같은 프로그램 안에서 그 파일을 지우려 하니 실패했다. `FileWriter`가 운영체제에게서 받은 **파일 핸들**을 아직 쥐고 있기 때문이다. Windows는 열려 있는 파일의 삭제를 막는다.

`flush()`는 "지금까지 쓴 내용을 디스크로 보내라"이고, `close()`는 "버퍼를 비우고 + 파일 핸들을 운영체제에 돌려줘라"다. `flush()`만으로는 파일을 놓지 않는다.

## 실험 3: 읽기만 해도 붙잡는다

쓰기는 확실히 닫아 둔 파일을 `FileReader`로 끝까지 읽고, 닫기 전과 후에 삭제를 시도했다.

```java
try (FileWriter w = new FileWriter("read_test.txt")) { w.write("hello"); }   // 쓰기는 닫음

FileReader r = new FileReader("read_test.txt");
while (r.read() != -1) {}
System.out.println(new File("read_test.txt").delete());   // false
r.close();
System.out.println(new File("read_test.txt").delete());   // true
```

```text
reader-open delete=false
reader-closed delete=true
```

**읽기만 해도** 닫지 않으면 파일을 붙잡고 있다. 끝까지 읽었다고(`-1`을 받았다고) 자동으로 닫히지 않는다. 지금 실습처럼 짧게 실행하고 끝나는 프로그램에서는 프로세스가 끝날 때 운영체제가 정리해 준다. 하지만 서버처럼 오래 도는 프로그램에서 이런 코드가 반복되면, 열린 핸들이 계속 쌓여 결국 "파일을 열 수 없음" 에러가 난다.

## try-with-resources로 바꾸기

그럼 `close()`를 맨 끝에 붙이면 될까? 중간에 예외가 나면 그 줄까지 가지 못한다. 그래서 예전에는 `finally`에서 닫았는데, `close()` 자체도 `IOException`을 던져서 코드가 금방 길어진다. Java 7부터는 **try-with-resources**를 쓴다.

```java
try (FileWriter writer = new FileWriter("output.txt")) {
    writer.write(str1);
    writer.write("File Test");
} catch (IOException e) {
    throw new RuntimeException(e);
}   // 정상이든 예외든, 블록을 벗어날 때 writer.close()가 자동 호출된다

try (FileReader reader = new FileReader("output.txt")) {
    int data;
    while ((data = reader.read()) != -1) {
        System.out.println((char) data);
    }
} catch (IOException e) {
    throw new RuntimeException(e);
}
```

`try (...)` 괄호 안에서 만든 객체는 블록이 끝날 때 자동으로 `close()`된다. `close()`는 `flush()`를 포함하니 `flush()`도 따로 쓸 필요가 없다.

```text
[try-with-resources] 파일 크기 = 5, 삭제 시도 → true
```

내용도 저장됐고 핸들도 반납됐다. 덤으로 `FileNotFoundException`은 `IOException`의 자식이다. 처리 내용이 같다면 [예외 처리 글]({{ site.baseurl }}/posts/java-exception-catch-by-type/)에서 정리한 대로 `catch (IOException e)` 하나로 받아도 된다.

| | 내용 저장 | 핸들 반납 | 예외 나도 정리 |
|---|---|---|---|
| 아무것도 안 함 | **X** (0 바이트) | X | X |
| `flush()`만 (수업 코드) | O | **X** | X |
| 끝에 `close()` | O | O | **X** (예외 시 건너뜀) |
| try-with-resources | O | O | O |

## 정리

- `FileWriter.write()`는 버퍼에 쓴다. `flush()`나 `close()` 없이 프로그램이 끝나면 내용이 디스크에 남지 않는다. 실제로 0바이트였다.
- `flush()`는 버퍼만 비우고 파일은 놓지 않는다. 닫지 않은 파일은 Windows에서 삭제되지 않았다.
- `FileReader`도 끝까지 읽었다고 자동으로 닫히지 않는다. 읽기만 해도 파일을 붙잡는다.
- 파일·DB 연결처럼 운영체제 자원을 여는 객체는 try-with-resources로 연다. 예외가 나도 자동으로 `close()`되고, `close()`는 `flush()`를 포함한다.

## 더 학습하면 좋은 개념

- **`AutoCloseable`** — try-with-resources에 넣을 수 있는 조건이다. 직접 만든 클래스도 이 인터페이스를 구현하면 같은 방식으로 정리할 수 있다. JDBC의 `Connection`, `PreparedStatement`, `ResultSet`도 전부 여기에 해당한다.
- **`BufferedReader.readLine()`** — 한 글자씩 `read()`하는 대신 한 줄씩 읽는다. 텍스트 파일은 보통 이렇게 읽는다.
- **`java.nio.file.Files`** — `Files.writeString(path, text)`, `Files.readString(path)`처럼 열고 닫기를 메서드 안에서 끝내는 API다. 짧은 파일은 이쪽이 실수할 여지가 적다.
- **문자 인코딩** — `FileWriter`는 지정하지 않으면 플랫폼 기본 인코딩을 쓴다(Java 18부터 UTF-8). 한글을 다룰 때는 `new FileWriter(file, StandardCharsets.UTF_8)`처럼 명시하는 습관이 안전하다.

## 참고 자료

- [The Java Tutorials - The try-with-resources Statement](https://docs.oracle.com/javase/tutorial/essential/exceptions/tryResourceClose.html)
- [Java SE 21 API - Writer.flush() / close()](https://docs.oracle.com/en/java/javase/21/docs/api/java.base/java/io/Writer.html)
- [Java SE 21 API - FileWriter](https://docs.oracle.com/en/java/javase/21/docs/api/java.base/java/io/FileWriter.html)
- [Java SE 21 API - java.nio.file.Files](https://docs.oracle.com/en/java/javase/21/docs/api/java.base/java/nio/file/Files.html)
