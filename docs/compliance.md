# IEC 61131-3 compliance

benchtop-plc targets IEC 61131-3, 4th edition (2025). This page lists the language
features and whether they are supported. It is updated in the same pull request
that changes a feature. The table describes the current implementation; an accepted
ADR can specify behavior that has not been implemented yet.

The 4th edition text was not available when this page was first written. Where a row
depends on the standard's details, it is based on the 3rd edition text and secondary
sources on the changes in the 4th edition, and its Notes say so.

Status: **Yes** – supported · **Partial** – supported with the limits in Notes ·
**No** – not yet supported · **Never** – deliberately not supported.

## Languages

| Feature                         | Status  | Notes                      |
| ------------------------------- | ------- | -------------------------- |
| Structured Text (ST)            | Partial | See the sections below     |
| Ladder Diagram (LD)             | No      |                            |
| Function Block Diagram (FBD)    | No      |                            |
| Sequential Function Chart (SFC) | No      |                            |
| Instruction List (IL)           | Never   | Removed in the 4th edition |

## Common elements

| Feature                       | Status | Notes                                                                                                                                                                                                                                            |
| ----------------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Comments `(* *)`, nested      | Yes    | [Conformance cases](../tests/conformance/comments.test.ts): nested blocks, delimiters in strings, LF/CRLF/CR                                                                                                                                     |
| Comments `//`                 | Yes    | [Conformance cases](../tests/conformance/comments.test.ts): line endings, delimiters in strings and EOF                                                                                                                                          |
| Comments `/* */`              | No     | 3rd edition basis ([#256](https://github.com/yasukei/benchtop-plc/issues/256)); use `(* *)` for block comments.                                                                                                                                  |
| Pragmas `{ }`                 | No     |                                                                                                                                                                                                                                                  |
| Identifiers, case-insensitive | Yes    | Single leading underscore allowed; consecutive/trailing underscores rejected (3rd edition, 6.1.2). CONTINUE is reserved; its statement is unsupported.                                                                                           |
| Reserved keywords             | Yes    | Audited against the maintainer's 127-word extraction from the formal syntax of JIS B 3503:2016, including TRUE/FALSE; unsupported constructs' words remain reserved. See the [audit and reference fixture](compiler-parser.md#source-and-names). |

## Elementary data types

| Type                                            | Status | Notes                                                                          |
| ----------------------------------------------- | ------ | ------------------------------------------------------------------------------ |
| BOOL                                            | Yes    |                                                                                |
| INT, DINT, UINT                                 | Yes    |                                                                                |
| SINT, USINT, UDINT                              | Yes    |                                                                                |
| LINT, ULINT                                     | Yes    | Canonical decimal strings, bigint arithmetic                                   |
| BYTE, WORD, DWORD                               | Yes    | Unsigned bit patterns, formatted with full-width hexadecimal digits            |
| LWORD                                           | Yes    | 64-bit patterns, hexadecimal display and bit access through bit 63             |
| REAL, LREAL                                     | Yes    | REAL uses binary32 at every result; LREAL uses binary64                        |
| TIME                                            | Yes    | Signed 32-bit milliseconds (ADR 0012)                                          |
| LTIME                                           | Yes    | Signed 64-bit nanoseconds; LT#/LTIME#, including us/ns                         |
| DATE, TIME_OF_DAY, DATE_AND_TIME and long forms | Yes    | ADR 0012 ranges; TOD/DT/LTOD/LDT aliases; long forms use exact nanoseconds     |
| CHAR, WCHAR, STRING, WSTRING                    | Yes    | ADR 0015: single-byte or UTF-16 code units; default capacity 80, maximum 1,024 |

## Literals

| Feature                                          | Status  | Notes                                                                                                                                                                                                                                                             |
| ------------------------------------------------ | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Integer literals, decimal, `2#` and `16#`        | Partial | Exact constants, typed by position (ADR 0013); based forms are unsigned (`-16#FF` is a unary expression); checked against the resulting type                                                                                                                      |
| Octal literals `8#`                              | Never   | Removed in the 4th edition (secondary source); rejected with `lex.malformed-number`                                                                                                                                                                               |
| Real literals with exponent                      | Yes     | Decimal point and fractional digits required, including before an exponent (3rd edition, 6.3.2).                                                                                                                                                                  |
| Boolean literals `TRUE`, `FALSE`                 | Yes     |                                                                                                                                                                                                                                                                   |
| Boolean literals `0`, `1`                        | Yes     | Integer constants in BOOL positions                                                                                                                                                                                                                               |
| Duration literals `T#`, `TIME#`, `LT#`, `LTIME#` | Yes     | Units d/h/m/s/ms/us/ns for TIME and LTIME; exact range checks precede TIME truncation toward zero. Only the largest unit may overflow (lower-unit limits are the requirement in #231; supplied text confirms largest-unit overflow only)                          |
| Typed literals `<type>#<value>`                  | Partial | All supported elementary types; based integer and bit-string forms included                                                                                                                                                                                       |
| Date and time-of-day literals                    | Yes     | All short and full prefixes; unpadded fields and underscore separators; Gregorian dates, precision and ranges checked                                                                                                                                             |
| String and character literals                    | Partial | Single/double quotes, typed prefixes and dollar escapes. CHAR/WCHAR require one code unit ([ADR 0015](adr/0015-derived-types-strings-and-references.md#strings-and-characters); [escape conformance cases](../tests/conformance/strings.test.ts)).                |
| `CHAR#16#41`, `WSTRING#'…'` and `WCHAR#'…'`      | No      | 3rd edition forms pending verification ([#92](https://github.com/yasukei/benchtop-plc/issues/92)). The supported typed forms are `CHAR#'A'`, `WSTRING#"…"` and `WCHAR#"A"` ([ADR 0015](adr/0015-derived-types-strings-and-references.md#strings-and-characters)). |

## Derived types and variables

| Feature                                         | Status  | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ----------------------------------------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `VAR` with initial values                       | Partial | Scalar constant expressions, including supported constant conversions, plus array and structure initializers. Omitted elements or members use defaults. See [array](../tests/conformance/arrays.test.ts) and [structure](../tests/conformance/structures.test.ts) conformance cases. Other calls and FB initializers are rejected.                                                                                                                          |
| Directly represented variables `%I`, `%Q`, `%M` | Partial | PROGRAM VAR and configuration/resource globals; X/B/W/D/L bind BOOL, corresponding integer/bit-string widths and REAL/LREAL; aliases allowed. I/Q: 64 bytes; M: 1,024. Unit numbering, little-endian storage and Q overlap warnings (ADR 0016 restrictions); no hierarchical/partial addresses or AT on FBs, temporaries, constants or parameters                                                                                                           |
| Direct addresses in ST bodies                   | No      | Direct address operands are excluded because the 3rd edition deprecates them. Use a located variable declared with `AT`. See [#92](https://github.com/yasukei/benchtop-plc/issues/92) for the 4th-edition check.                                                                                                                                                                                                                                            |
| Bit address shorthand `%IX1` or `%I1`           | No      | Bit addresses deliberately require a size and byte.bit position, as in `%IX0.1` ([ADR 0016](adr/0016-configurations-tasks-and-global-variables.md#direct-addresses)).                                                                                                                                                                                                                                                                                       |
| `VAR_INPUT`, `VAR_OUTPUT`                       | Partial | Scalar/array/structure function parameters, FB ports and PROGRAM parameters; per-instance configuration connections; PROGRAM VAR_IN_OUT only for interface variables (ADR 0017)                                                                                                                                                                                                                                                                             |
| `R_EDGE` / `F_EDGE` input qualifiers            | No      | 3rd edition basis ([#256](https://github.com/yasukei/benchtop-plc/issues/256)); use an explicit `R_TRIG` or `F_TRIG` instance.                                                                                                                                                                                                                                                                                                                              |
| Function block instances as inputs              | No      | Deferred by [ADR 0014](adr/0014-user-defined-pous.md#deferred-scope).                                                                                                                                                                                                                                                                                                                                                                                       |
| `VAR_TEMP`                                      | Partial | PROGRAM: fresh each scan; FUNCTION_BLOCK: fresh each call; functions and methods: interface variables and arrays of them only; FB instances forbidden in VAR_TEMP (restrictions)                                                                                                                                                                                                                                                                            |
| `VAR_IN_OUT`                                    | Partial | Scalar/array/structure FUNCTION/FUNCTION_BLOCK aliases; exact-type variable/element/member/dereference required every call; formal only, no initializers or instance/bit actuals; PROGRAM in-outs hold interface variables bound to exact-type mutable globals by the configuration (restrictions)                                                                                                                                                          |
| `VAR_GLOBAL`, `VAR_EXTERNAL`                    | Partial | Configuration/resource globals; PROGRAM/FB externals with exact types and CONSTANT matching. Shared storage, derived types, references, FBs and direct addresses; FUNCTION externals rejected; global RETAIN/NON_RETAIN supported (ADR 0016)                                                                                                                                                                                                                |
| `CONSTANT`                                      | Partial | Elementary, string, character, alias, enum and subrange typed constants, on `VAR`, configuration/resource `VAR_GLOBAL`, and matching `VAR_EXTERNAL`; no `AT` or FB instances. Earlier constants only; folded without runtime storage (ADR 0014, ADR 0016)                                                                                                                                                                                                   |
| `RETAIN`, `NON_RETAIN`                          | Partial | PROGRAM/FB VAR, VAR_INPUT, VAR_OUTPUT and VAR_GLOBAL; inheritance with member overrides. Timers and references never retained; no FUNCTION, TEMP, IN_OUT, EXTERNAL, CONSTANT or AT combinations (ADR 0016; 3rd edition basis)                                                                                                                                                                                                                               |
| `TYPE` declarations                             | Partial | One type per separate compiler source, ordered before POUs; case-insensitive shared namespace; elementary aliases and defaults (ADR 0015). PLCopen XML exchanges these sources; the web app lists and edits them before the POUs.                                                                                                                                                                                                                           |
| Enumerations                                    | Partial | Implicit/explicit integer values, qualified/contextual literals, assignment, equality, CASE, MOVE/SEL/MUX, scalar POU parameters/results and CONSTANT; no ordering, conversion or enum ranges (restrictions; 3rd edition basis).                                                                                                                                                                                                                            |
| Anonymous enumerations                          | No      | Declare a named enumeration in a separate `TYPE` source ([ADR 0015](adr/0015-derived-types-strings-and-references.md#enumerations); 3rd edition basis).                                                                                                                                                                                                                                                                                                     |
| Subranges                                       | Partial | Named/inline integer limits, lower-bound defaults, constant checks and runtime store faults; exact in-outs compare base and limits; forbidden as FOR controls (restriction; 3rd edition basis).                                                                                                                                                                                                                                                             |
| Arrays                                          | Partial | Up to three dimensions, 10,000 scalar leaves, nested arrays, initializers, indexing and whole-array assignment/selection; inline function block instance arrays with indexed calls and per-element state (ADR 0015).                                                                                                                                                                                                                                        |
| Structures                                      | Partial | Named structures, member defaults, nested array/member access, initializers, whole-structure assignment/MOVE/SEL/MUX and scalar monitoring (ADR 0015).                                                                                                                                                                                                                                                                                                      |
| Variable-length arrays                          | Partial | `ARRAY[*, ...]` only in direct VAR_IN_OUT, matching rank/element types, actual bounds and DINT LOWER_BOUND/UPPER_BOUND with constant dimension (ADR 0015; 3rd edition basis).                                                                                                                                                                                                                                                                               |
| References                                      | Partial | `REF_TO`, `REF`, `^`, `NULL`, exact data targets, covariant instance targets, identity equality, MOVE/SEL/MUX, dereferenced in-outs, parameters/results and recursive structures (ADR 0015). Persistent targets only; user block/class references, dynamic dereferenced method/body calls, and reference/interface assignment attempts (ADR 0017); no standard block/interface targets, allocation or pointer arithmetic (restrictions; 3rd edition basis). |

## Program organization units

| Feature                    | Status  | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| -------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `PROGRAM`                  | Partial | One implicit PROGRAM or 1–64 configured instances; VAR_INPUT/VAR_OUTPUT connections; VAR_IN_OUT only for interface variables bound to exact-type globals; no AT on parameters (restrictions)                                                                                                                                                                                                                                                                       |
| `FUNCTION`                 | Partial | Multi-source compilation; scalar values, arrays and structures as inputs, outputs, in-outs and results. Resultless functions, fresh locals, defaults, formal/positional calls and RETURN. No FB instances. VAR_TEMP only for interface variables or arrays of them. See [aggregate parameter and result conformance cases](../tests/conformance/aggregate-parameters.test.ts).                                                                                     |
| `FUNCTION_BLOCK`           | Partial | Persistent independent instances; arbitrary acyclic nesting; VAR_INPUT/VAR_OUTPUT/VAR_IN_OUT/VAR/VAR_TEMP; no direct addresses (restrictions)                                                                                                                                                                                                                                                                                                                      |
| Methods on function blocks | Partial | Access checked by type, fresh locals and formal/positional calls ([ADR 0017](adr/0017-classes-methods-interfaces-and-namespaces.md); [conformance cases](../tests/conformance/methods.test.ts)). Methods precede the body and cannot declare instances, VAR_EXTERNAL or retention, use instance VAR_IN_OUT, or call the body through THIS. VAR_TEMP is limited to interface variables or arrays of them. See [Method restrictions](#method-restrictions-adr-0017). |
| Classes                    | Partial | ADR 0017: bodyless types, methods, instance arrays, retention and monitoring; single inheritance, ABSTRACT and FINAL; IMPLEMENTS; see class restrictions                                                                                                                                                                                                                                                                                                           |
| Inheritance                | Yes     | ADR 0017: same-kind EXTENDS, dynamic OVERRIDE, SUPER methods/bodies, ABSTRACT and FINAL; conservative recursion checks                                                                                                                                                                                                                                                                                                                                             |
| Interfaces                 | Partial | ADR 0017: prototypes, multiple interface inheritance, IMPLEMENTS, NULL/identity, dynamic calls, persistent instance targets; see interface restrictions.                                                                                                                                                                                                                                                                                                           |
| Namespaces                 | Partial | Dotted source wrappers, absolute qualified names, USING and namespace-scoped INTERNAL (ADR 0017). [INTERNAL access conformance cases](../tests/conformance/namespace-access.test.ts).                                                                                                                                                                                                                                                                              |

## Operators and statements (ST)

Unary `+`, `-` and `NOT` bind more tightly than `**`, which binds more tightly
than `*`, `/` and `MOD` (IEC 61131-3 Ed. 3 Table 71). For comparisons,
benchtop-plc follows the separate precedence levels in the Ed. 3 Annex A
grammar. Relational operators (`<`, `>`, `<=`, `>=`) bind more tightly than
equality operators (`=`, `<>`). In Table 71 both groups have the same precedence.
For example, `FALSE = 1 < 2` is `FALSE = (1 < 2)`. Binary operators of equal
precedence associate left, including `**`. See the full
[operator order](compiler-parser.md#syntax-and-values) and [#92](https://github.com/yasukei/benchtop-plc/issues/92).

| Feature                                       | Status  | Notes                                                                                                                                                                                                                                                                        |
| --------------------------------------------- | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `+ - * / MOD`, unary `+` and `-`              | Yes     | MOD accepts integers only; TIME/LTIME support duration addition/subtraction, scaling by a numeric right operand, and unary signs (minus rejects unsigned integers); calendar differences yield TIME/LTIME, TOD/DT ± duration select the narrowest matching signature         |
| Assignment attempt `?=`                       | Partial | Interface or user-instance reference target/source, or NULL source; actual-type check binds or clears the target (ADR 0017).                                                                                                                                                 |
| `**`                                          | Yes     | ANY_REAL base, independent ANY_NUM exponent; untyped integer base becomes LREAL; result has the base type (ADR 0013)                                                                                                                                                         |
| `AND`, `&`, `OR`, `XOR`, `NOT`                | Yes     | BOOL and BYTE/WORD/DWORD/LWORD only; operands use their common bit type; `&` is an alias for AND                                                                                                                                                                             |
| Comparisons                                   | Yes     | Common type per ADR 0013; BOOL ordering is `FALSE < TRUE`; calendar values compare chronologically                                                                                                                                                                           |
| Bit access `x.n`                              | Yes     | BYTE/WORD/DWORD/LWORD variables; a constant index within the width, readable and writable                                                                                                                                                                                    |
| Partial access `.%X`, `.%B`, `.%W`, `.%D`     | No      | 3rd edition basis ([#256](https://github.com/yasukei/benchtop-plc/issues/256)); `x.n` provides single-bit access.                                                                                                                                                            |
| Assignment `:=`                               | Yes     | Only ADR 0013 widening is implicit; narrowing needs an explicit conversion                                                                                                                                                                                                   |
| Function calls as statements and `=>` outputs | Yes     | Formal and non-formal user/standard function calls; standard inputs are mandatory; extensible inputs use consecutive IN numbers; writable outputs follow assignment widening; FB inputs remain formal only                                                                   |
| `EN` / `ENO` execution control                | No      | Deferred by [ADR 0014](adr/0014-user-defined-pous.md#deferred-scope).                                                                                                                                                                                                        |
| Negated output bindings                       | No      | 3rd edition basis ([#256](https://github.com/yasukei/benchtop-plc/issues/256)); bind to a variable and negate it separately.                                                                                                                                                 |
| FB call with named inputs                     | Yes     |                                                                                                                                                                                                                                                                              |
| `IF`, `CASE`, `WHILE`, `REPEAT`               | Yes     | CASE accepts integer or enumeration selectors. Labels are constant; ranges are limited to integers. See [ADR 0015](adr/0015-derived-types-strings-and-references.md#enumerations) and the [enumerated CASE conformance cases](../tests/conformance/derived-scalars.test.ts). |
| `FOR`                                         | Partial | Integer controls and bounds; statically identifiable control writes in the body are rejected (Ed. 3, 7.3.3.4.2); see below for analysis limits.                                                                                                                              |
| `EXIT`, `RETURN`                              | Yes     | RETURN leaves the current POU                                                                                                                                                                                                                                                |
| `CONTINUE`                                    | No      |                                                                                                                                                                                                                                                                              |

`FOR` rejects assignments, nested FOR reuse, `=>` output targets, `VAR_IN_OUT`
actuals and `REF()` arguments that write or expose an active control variable
inside its body. Reads and writes after `END_FOR` remain allowed. Changes through
aliases acquired before the loop, called POUs using `VAR_EXTERNAL`, and calls in
initial/final/step expressions are not analyzed across calls.

## Standard functions

| Feature                                                                                    | Status  | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------------------------------------------------------------------------------ | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `ABS`, `MIN`, `MAX`, `LIMIT`, `SEL`                                                        | Yes     | ABS: ANY_NUM; selection: all compatible supported elementary types, including BOOL and calendar types; set-based common type (ADR 0013)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Type conversion                                                                            | Partial | All supported numeric pairs; BOOL → integer; BOOL/bit-string pairs; integer ↔ bit string; REAL ↔ DWORD and LREAL ↔ LWORD bit reinterpretation; overloaded TO_ forms. TIME ↔ integer (milliseconds) and LTIME ↔ integer (nanoseconds) are extensions; TIME ↔ LTIME changes resolution; calendar conversion families and overloaded forms are supported; STRING/WSTRING ↔ every non-character elementary type, STRING ↔ WSTRING, CHAR ↔ STRING, WCHAR ↔ WSTRING, CHAR ↔ WCHAR, CHAR ↔ BYTE and WCHAR ↔ WORD, including overloaded TO_ forms; [TOD/LTOD conversion conformance cases](../tests/conformance/time-date-functions.test.ts) |
| Numeric (`SQRT`, `LN`, `LOG`, `EXP`, `SIN`, `COS`, `TAN`, `ASIN`, `ACOS`, `ATAN`, `ATAN2`) | Yes     | ANY_REAL; radians; ATAN2(y, x); non-finite results fault                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Arithmetic (`ADD`, `MUL`, `SUB`, `DIV`, `MOD`, `EXPT`, `MOVE`)                             | Yes     | ADD/MUL extensible; MOD: ANY_INT only; EXPT as `**`. MOVE accepts elementary and derived values, including whole [arrays](#array-restrictions-adr-0015) and [structures](#structure-restrictions-adr-0015). See the [array](../tests/conformance/arrays.test.ts) and [structure](../tests/conformance/structures.test.ts) conformance cases.                                                                                                                                                                                                                                                                                         |
| Generic `ADD`, `SUB`, `MUL`, `DIV` on time types                                           | No      | 3rd edition basis ([#256](https://github.com/yasukei/benchtop-plc/issues/256)); supported signatures are available as operators and [named time and date functions](runtime.md#time-and-date-functions).                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Bit shift (`SHL`, `SHR`, `ROL`, `ROR`)                                                     | Yes     | ANY_BIT with independent ANY_INT count; width-based zero fill or rotation, including 64 bits                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Bitwise call forms (`AND`, `OR`, `XOR`, `NOT`)                                             | Yes     | ANY_BIT, including BOOL; AND/OR/XOR extensible                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Selection (`MUX`) and comparison (`GT`, `GE`, `EQ`, `LE`, `LT`, `NE`)                      | Yes     | Compatible ANY_ELEMENTARY including BOOL and calendar types; all comparisons except NE extensible; MUX selector is ANY_INT                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `EQ` / `NE` calls on enumerations                                                          | No      | Enumerations support the `=` and `<>` operators ([ADR 0015](adr/0015-derived-types-strings-and-references.md#enumerations)).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `TRUNC_<B>`, `<A>_TRUNC_<B>`                                                               | Yes     | ANY_REAL → ANY_INT, toward zero then wraps; no constant evaluation                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Untyped `TRUNC(x)`                                                                         | Never   | Removed in the 4th edition (secondary source); use a destination-typed TRUNC form                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `<A>_BCD_TO_<B>`, `<A>_TO_BCD_<B>`                                                         | Yes     | All integer/bit-string pairs except BOOL; packed unsigned BCD; invalid digits or negative encoding inputs fault; results wrap                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `IS_VALID_BCD`                                                                             | No      | 3rd edition basis ([#256](https://github.com/yasukei/benchtop-plc/issues/256)); converting invalid BCD digits faults.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `IS_VALID`                                                                                 | No      | Deliberately omitted. NaN and infinities cannot become variable values ([ADR 0010](adr/0010-operating-states-restarts-and-runtime-errors.md)).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Endianness conversions                                                                     | No      | `TO_BIG_ENDIAN`, `TO_LITTLE_ENDIAN`, `BIG_ENDIAN_TO`, `LITTLE_ENDIAN_TO` (3rd edition basis, [#256](https://github.com/yasukei/benchtop-plc/issues/256)).                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Time and date functions                                                                    | Yes     | Named duration/calendar arithmetic and long forms; CONCAT, SPLIT with INT outputs and BOOL result, DAY_OF_WEEK (0 = Sunday); constructors and splits use millisecond components                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| String functions                                                                           | Yes     | LEN, LEFT, RIGHT, MID, extensible CONCAT, INSERT, DELETE, REPLACE and FIND for STRING/WSTRING; ADR 0015 positions, clamping and faults; results capped at 1,024 code units; [DELETE clamping conformance case](../tests/conformance/string-functions.test.ts)                                                                                                                                                                                                                                                                                                                                                                        |

### Formal standard function inputs

Formal inputs may be supplied in any order and are evaluated once in source order.
All inputs are required; extensible numbered inputs must be consecutive. Unknown
or duplicate names and missing inputs reject the call without follow-on type errors;
independent errors in the supplied expressions are still reported. With a constant
operand, formal `NOT(IN := ...)` retains unary `NOT(...)` constant-expression support.

| Function family                                                         | Formal inputs                                           |
| ----------------------------------------------------------------------- | ------------------------------------------------------- |
| Unary numeric, NOT, MOVE, conversions, truncation, BCD, LEN             | `IN`                                                    |
| SUB, DIV, MOD, EXPT, NE                                                 | `IN1`, `IN2`                                            |
| Extensible ADD, MUL, AND, OR, XOR, MIN, MAX, GT, GE, EQ, LE, LT, CONCAT | `IN1` through `INn`                                     |
| SEL                                                                     | `G`, `IN0`, `IN1`                                       |
| MUX                                                                     | `K`, then `IN0` through `INn`                           |
| LIMIT                                                                   | `MN`, `IN`, `MX`                                        |
| SHL, SHR, ROL, ROR                                                      | `IN`, `N`                                               |
| LEFT, RIGHT; MID, DELETE                                                | `IN`, `L`; `IN`, `L`, `P`                               |
| INSERT; REPLACE; FIND                                                   | `IN1`, `IN2`, `P`; `IN1`, `IN2`, `L`, `P`; `IN1`, `IN2` |
| ATAN2                                                                   | `Y`, `X`                                                |

These names follow the IEC 61131-3 function tables, cross-checked against
[matiec's transcription of 2nd-edition Tables 22–29](https://github.com/beremiz/matiec/blob/3a41303bcb4e50403417bc39c63f88981d7d961e/lib/create_standard_function_txt.sh).
ATAN2 is absent from those older tables; its `Y`, `X` inputs follow the
[published Rusty declaration](https://github.com/PLC-lang/rusty/blob/e911ee5e0bce0ba60086ff5269d74090a27c32d6/libs/stdlib/iec61131-st/arithmetic_functions.st).
Later-edition verification remains pending. Time/date functions keep their existing
input names.

## Standard function blocks

Names in this section follow the IEC 61131-3 3rd-edition function block families,
consistent with PLCnext's typed timer names. CODESYS aliases LTON/LTOF/LTP are
not provided. Overloaded names select from typed PT/PV calls and member assignments
within the declaring PROGRAM or FUNCTION_BLOCK, using ADR 0013 common types and
ADR 0014 exclusions. Untyped constants and expressions reading inferred
PT/PV/ET/CV ports do not select; defaults remain TIME/INT, outputs never select,
and typed names provide an explicit choice. This POU-local inference rule is a
benchtop-plc restriction pending IEC edition verification (see #92).

| Feature                              | Status | Notes                                                                                                                                    |
| ------------------------------------ | ------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `TON`, `TOF`, `TP`                   | Yes    | TIME PT/ET unless PT selects LTIME; negative PT is zero                                                                                  |
| `R_TRIG`, `F_TRIG`                   | Yes    | FALSE-initialized M; first call pulses for R_TRIG CLK=TRUE or F_TRIG CLK=FALSE (ADR 0029)                                                |
| `CTU`, `CTD`, `CTUD`                 | Yes    | INT counters unless PV selects another type; saturation at type limits                                                                   |
| Typed counters                       | Yes    | CTU/CTD/CTUD with _INT, _DINT, _LINT, _UDINT, _ULINT; exact 64-bit counts                                                                |
| `SR`, `RS`                           | Yes    | Set dominant / reset dominant; Q1 initially FALSE                                                                                        |
| `TON_TIME`, `TOF_TIME`, `TP_TIME`    | Yes    | Same behavior as unsuffixed TIME timers                                                                                                  |
| `TON_LTIME`, `TOF_LTIME`, `TP_LTIME` | Yes    | LTIME PT/ET; nanoseconds from injected fractional-ms clock, limited by host resolution and floating-point precision; negative PT is zero |

## Configuration elements

| Feature                    | Status  | Notes                                                                                                                                                                                                                                                                                                                            |
| -------------------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `CONFIGURATION` in source  | Partial | One optional source; implicit configuration for a single PROGRAM. PLCopen XML exchanges exact sources and reconstructs configurations for multiple tasks/event inputs; the web app edits the source and runs up to 16 cyclic/event tasks. ADR 0016, based on 3rd edition and secondary sources.                                  |
| `RESOURCE`                 | Partial | Exactly one; arbitrary `ON` identifier is ignored. Configuration/resource globals with matching PROGRAM/FB externals.                                                                                                                                                                                                            |
| `VAR_ACCESS`, `VAR_CONFIG` | No      | Deferred by [ADR 0016](adr/0016-configurations-tasks-and-global-variables.md#deferred-scope).                                                                                                                                                                                                                                    |
| `TASK`                     | Partial | 1–16 non-preemptive tasks; priority 0–65535 (0 highest), then longest wait and declaration order. Exactly one of literal TIME/LTIME INTERVAL (10 ms–1 h, 10 ms steps) and SINGLE (non-constant BOOL global or supported %IX bit). GCD tick, rising-edge sampling, skipped activation overruns and per-task telemetry (ADR 0016). |
| Program instances          | Partial | 1–64, `WITH` required; same/different PROGRAM bodies, separate memory, declaration order. Named input/output connections to constants, globals and typed I/Q/M addresses; output connections cannot target I.                                                                                                                    |

## Implementation-dependent parameters

| Parameter                                 | Value                                                                                                                                                                                                                                                                                                   |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Range and resolution of TIME              | Signed 32-bit milliseconds, −2147483648 to 2147483647; arithmetic wraps modulo 2^32; real scaling is exact then rounds once, nearest with ties to even; integer division truncates toward zero; out-of-range literals and external values are rejected                                                  |
| TIME durations finer than 1 ms            | Truncate toward zero after the exact range check. For example, `T#1.5ms` is 1 ms and `T#-1.5ms` is −1 ms ([ADR 0012](adr/0012-elementary-data-types.md#loss-of-resolution)).                                                                                                                            |
| Range and resolution of DATE              | Unsigned 32-bit seconds, whole days only: D#1970-01-01 to D#2106-02-07                                                                                                                                                                                                                                  |
| Range and resolution of TOD               | Milliseconds since midnight, TOD#00:00:00 to TOD#23:59:59.999                                                                                                                                                                                                                                           |
| Range and resolution of DT                | Unsigned 32-bit seconds: DT#1970-01-01-00:00:00 to DT#2106-02-07-06:28:15                                                                                                                                                                                                                               |
| Long calendar ranges                      | Signed 64-bit nanoseconds; LDATE#1677-09-22 to LDATE#2262-04-11 (whole days); LTOD#00:00:00 to LTOD#23:59:59.999999999; LDT#1677-09-21-00:12:43.145224192 to LDT#2262-04-11-23:47:16.854775807                                                                                                          |
| Calendar out-of-range results             | TOD/LTOD wrap modulo one day, negative results count back from midnight; DATE/DT/LDATE/LDT fault with runtime.invalid-value. Coarser units floor toward negative infinity before range checking; literals and external values are rejected rather than wrapped                                          |
| Calendar differences                      | DATE/TOD/DT differences wrap as signed 32-bit millisecond TIME; long forms wrap as signed 64-bit nanosecond LTIME. A 31-day DT difference gives T#-18d17h2m47s296ms; use LDT for longer differences                                                                                                     |
| Calendar conversion extensions            | DATE_TO_LDATE, LDATE_TO_DATE, LDT_TO_LDATE and overloaded TO_ forms; exact day/time extraction and floor quantization                                                                                                                                                                                   |
| Integer and bit-string ranges             | Signed SINT/INT/DINT/LINT: 8/16/32/64 bits; unsigned USINT/UINT/UDINT/ULINT and BYTE/WORD/DWORD/LWORD: 8/16/32/64 bits, respectively                                                                                                                                                                    |
| Default scalar values                     | FALSE for BOOL; DATE/LDATE and DT/LDT default to 1970-01-01 (midnight for DT/LDT), TOD/LTOD to midnight; storage zero for all other types                                                                                                                                                               |
| Negative zero                             | Normalized to zero for every numeric type; a deviation from IEC 60559                                                                                                                                                                                                                                   |
| Type of untyped literals                  | Exact constants typed by typed neighbors, otherwise destination, otherwise DINT, LINT or exactly representable LREAL; real defaults to LREAL (ADR 0013)                                                                                                                                                 |
| Conversion of operands of different types | Set-based common type (ADR 0013): INT + UINT → DINT, DINT + REAL → LREAL, REAL + LREAL → LREAL, MAX(INT, UINT, REAL) → REAL; DINT + UDINT → LINT; LINT + ULINT and LINT + REAL have no common type                                                                                                      |
| Reaction to integer overflow              | Computed typed results and out-of-range integer conversions wrap (ADR 0010); out-of-range literals/untyped constants are compile errors; [DINT division overflow conformance case](../tests/conformance/conversions-literals.test.ts)                                                                   |
| Real → integer conversion                 | Nearest, ties to even, then wraps into the destination; vendor tie-breaking rules can differ                                                                                                                                                                                                            |
| TIME ↔ integer extensions                 | SINT/USINT/INT/UINT/DINT/UDINT/LINT/ULINT ↔ TIME use milliseconds; integer ↔ LTIME use nanoseconds, integer and TIME results wrap to their destination width                                                                                                                                            |
| Reaction to division by zero              | FAULT; `x MOD 0` is 0 (ADR 0010)                                                                                                                                                                                                                                                                        |
| MUX selector out of range                 | FAULT with runtime.invalid-value; zero-based selector must identify one supplied value                                                                                                                                                                                                                  |
| Negative shift/rotate count               | FAULT with runtime.invalid-value; nonnegative shifts at/above width yield zero, rotations reduce modulo width                                                                                                                                                                                           |
| BCD out-of-range results                  | Destination-width wrap; negative encoding inputs and invalid decimal digits fault with runtime.invalid-value                                                                                                                                                                                            |
| Reaction to non-finite REAL results       | FAULT (ADR 0010)                                                                                                                                                                                                                                                                                        |
| Constant evaluation budget                | Decimal scales within ±10,000; larger powers are rejected as `type.invalid-constant` before allocation, including underflows                                                                                                                                                                            |
| Maximum loop iterations per scan          | 200,000, then FAULT (ADR 0010)                                                                                                                                                                                                                                                                          |
| Syntactic source nesting                  | 32 syntax levels combining expressions, statements, initializers and anonymous types; flat operator/access chains count as one level. Exceeding this returns `syntax.nesting-limit`. Named function block instance hierarchies are excluded (ADR 0021).                                                 |
| Recursive syntax-tree depth               | 256 levels including every operator/access in flat chains, shared with enclosing syntax; exceeding this returns `syntax.tree-depth-limit`. This permits 257-term flat sums/OR expressions at top level (ADR 0021).                                                                                      |
| FOR control value after completion        | Increment then check. `1 TO 3` leaves 4. If the next increment would leave the control type's range, the loop ends and keeps the last value used by the body. See the [FOR type-limit conformance cases](../tests/conformance/for-type-limits.test.ts).                                                 |
| Task cycle times                          | Explicit configuration: whole multiples of 10 ms, 10 ms–1 h; implicit configuration UI: 10, 20, 50 and 100 ms                                                                                                                                                                                           |
| Task timing precision                     | Scheduler ticks use the greatest common divisor of cyclic intervals, or 10 ms for event-only resources. Browser ticks can arrive late. Task durations use the injected clock in milliseconds, with browser-dependent resolution. See [Task scheduling](runtime.md#task-scheduling).                     |
| Timer preset (PT) changes                 | TON, TOF and TP sample PT on every call while timing. Completion stays latched until reset. After completion, ET follows PT while the timer remains latched. See [Timers and edges](runtime.md#timers-and-edges).                                                                                       |
| Counter limits                            | CV saturates at the bounds of the selected type. INT, DINT and LINT use signed 16-, 32- and 64-bit limits. UDINT and ULINT use unsigned 32- and 64-bit limits, with a lower bound of zero. See the [typed counter conformance cases](../tests/conformance/typed-function-blocks.test.ts).               |
| Maximum identifier length                 | The compiler imposes no explicit length limit.                                                                                                                                                                                                                                                          |
| Maximum inputs of extensible functions    | The compiler imposes no explicit input-count limit. Formal inputs must still use consecutive numbers. See [Formal standard function inputs](#formal-standard-function-inputs).                                                                                                                          |
| Accuracy of numeric functions             | REAL results are rounded to IEEE 754 binary32 and LREAL results use binary64. Roots, logarithms, exponentials and trigonometric functions use the host's JavaScript `Math` functions. benchtop-plc guarantees no separate error bound. See [Standard signatures](type-checking.md#standard-signatures). |
| Direct-address ranges                     | I/Q: 64 bytes; M: 1,024 bytes. X bits 0–7 per byte; B/W/D/L indices count 1/2/4/8-byte units; little-endian; non-finite REAL/LREAL reads fault                                                                                                                                                          |

Bit-string conversions follow the IEC binary-transfer rules (based on the 3rd
edition text). INT_TO_DWORD(-1) is 16#0000FFFF without sign extension;
WORD_TO_INT(16#FFFF) is -1. `<bits>_TO_BOOL` tests the rightmost bit, so
BYTE_TO_BOOL(2) is FALSE. REAL_TO_DWORD(1.0) is 16#3F800000;
DWORD_TO_REAL rejects NaN/infinity patterns and normalizes negative zero.
The compiler emits `type.portability` for REAL ↔ DWORD, LREAL ↔ LWORD and bit strings → BOOL:
some vendor runtimes convert the numeric value or test any nonzero bit instead.
External IR initial values, writes, forces and project initializer ranges are
validated; wrapping applies only to computed program results and conversions.

64-bit values remain exact across JSON IR, Worker messages, snapshots, monitor writes/forces
and PLCopen XML (`<LINT/>`, `<ULINT/>`, `<LWORD/>`, `<derived name="LTIME"/>`). LTIME scales by real
operands using exact bigint fractions with one nearest-even rounding. LTIME_TO_TIME
truncates toward zero, then wraps. Integer-to-real and real-to-integer conversions
round nearest, ties to even; 64-bit integers require an explicit conversion to reals.
LREAL ↔ LWORD follows IEEE binary64 bit reinterpretation and reports the same
portability warning as REAL ↔ DWORD.

Calendar conversion semantics follow ADR 0013, based on the 3rd edition text and
secondary sources for the 4th edition long forms: DT → DATE/TOD/LTOD/LDT,
LDT → DT/DATE/TOD/LTOD, and TOD ↔ LTOD. LDT_TO_DT floors fractional seconds;
pre-epoch conversions to DATE or DT fault. DATE → LDATE, LDATE → DATE and
LDT → LDATE are extensions. Calendar values carry no time zone. Named calendar
functions support arithmetic, component construction/extraction and weekdays (#73).
A wall-clock function remains unsupported (ADR 0003).
PLCopen XML exchanges DATE/TOD/DT as elementary elements and LDATE/LTOD/LDT as
`derived` names, since TC6 v2.01 has no long time/date elements. Legacy long
time/date elements still open (see [project-format.md](project-format.md#long-time-and-date-types)). The monitor
reads, writes and forces their IEC literals with full stored precision.

Time/date component functions use YEAR/MONTH/DAY/HOUR/MINUTE/SECOND/MILLISECOND;
long splits discard sub-millisecond precision. Constructors reject impossible
components and out-of-range results, and DT floors to seconds. SPLIT functions
return TRUE on success. These signatures, including the long forms, follow the
issue #73 scope; the 4th edition text has not been independently checked.

## Function and method result assignment

IEC 61131-3 Ed. 3, 7.3.3.2.3 requires an assignment to the POU's result during
each evaluation without EN/ENO. A function or concrete method with no possible
result write is rejected with `pou.result-not-assigned`; a completed invocation
without an actual write faults with `runtime.result-not-assigned`. Member,
element and bit assignments, output copies and writes through in-out aliases
count; merely passing an in-out does not. Interface prototypes and abstract
methods are exempt from the body check. See [ADR 0028](adr/0028-result-assignment.md)
and the [conformance cases](../tests/conformance/result-assignment.test.ts).

## Differences from vendor runtimes

The compiler reports `type.portability` at the following calls, including their
resolved overloaded `TO_<B>` forms. These warnings allow loading and execution.

| Functions                                                        | benchtop-plc                                                                              | CODESYS / TwinCAT                  |
| ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | ---------------------------------- |
| `REAL_TO_DWORD`, `DWORD_TO_REAL`                                 | Reinterpret the IEEE binary32 bit pattern; `REAL_TO_DWORD(1.0)` is `16#3F800000`          | Convert the numeric value          |
| `LREAL_TO_LWORD`, `LWORD_TO_LREAL`                               | Reinterpret the IEEE binary64 bit pattern; `LREAL_TO_LWORD(1.0)` is `16#3FF0000000000000` | Convert the numeric value          |
| `BYTE_TO_BOOL`, `WORD_TO_BOOL`, `DWORD_TO_BOOL`, `LWORD_TO_BOOL` | Return the rightmost bit; converting 2 returns FALSE                                      | Return TRUE for any non-zero value |

Real → integer conversion rounds to nearest, ties to even in benchtop-plc (for
example, `REAL_TO_INT(2.5)` is 2 and `REAL_TO_INT(3.5)` is 4). Vendor tie-breaking
can depend on the runtime or target hardware. This difference has no compiler
warning; check rounding expectations when porting a program. See
[ADR 0013](adr/0013-conversions-literals-and-operators.md).

## User function restrictions and standard checks

Without an explicit configuration, multi-POU compilation requires one PROGRAM.
A configuration can run instances of the same or different PROGRAM bodies
([ADR 0016](adr/0016-configurations-tasks-and-global-variables.md);
[configuration conformance cases](../tests/conformance/configuration.test.ts)).
Each POU has its own source text. Global POU names share a case-insensitive
namespace with the standard names.
PLCopen XML preserves ordered POU sources, including parseable
projects with semantic errors. The web editor shows the first program (or first
POU); the POU list adds functions and function blocks.

The following ADR 0014 choices follow the 3rd edition and secondary sources and
still need verification against the 4th edition: functions without a result type,
omitted-input defaults in formal user calls, and the direct/indirect recursion ban.
An empty user call uses all declared input defaults when there are no required in-outs. Non-formal calls support only
input-only functions, with every input supplied in declaration order; this is
Partial support of the standard's non-formal parameter list.

Project restrictions: functions cannot declare FB instances, and VAR_TEMP in
functions is limited to interface variables or arrays of them
([ADR 0023](adr/0023-interface-in-outs-and-temporaries.md)). PROGRAM allows VAR_INPUT/VAR_OUTPUT;
VAR_IN_OUT is limited to interface variables or arrays of them, with required configuration bindings
to mutable globals of exactly the same type. As recorded in
[ADR 0023](adr/0023-interface-in-outs-and-temporaries.md), these connections alias
global storage without copying; missing bindings report `call.missing-in-out`,
including under the implicit configuration. Direct addresses are allowed
in PROGRAM VAR and configuration/resource globals, and are forbidden in both
functions and function blocks.
CONSTANT is supported on VAR, VAR_GLOBAL and matching VAR_EXTERNAL, with elementary, string, character, alias, enum and subrange types and no AT. VAR_IN_OUT supports exact-type scalar/array/structure/reference caller variables, elements, members and dereferenced storage in formal calls only; instance members, bits, expressions and FB instances are rejected (restrictions).
Function locals, outputs and results are fresh per call. Operands and arguments
evaluate left to right; the 200,000-iteration limit is shared by all calls in a scan.

User FB inputs, outputs and VAR persist per instance; VAR_TEMP restarts from its
initializer each call (or each PROGRAM scan). Instances are allowed in VAR and configuration/resource globals;
acyclic nesting has no language depth limit. Inputs are readable/writable and
outputs readable from outside; internal members and nested instances are private.
Omitted FB inputs retain previous values. Standard and user FB `=>` bindings copy
outputs after the call. Load/cold reset initializes every nested instance, including
standard FB private state; STOP/RUN and FAULT preserve it. Every persistent scalar
member has a dotted monitor identity for snapshots, writes and forces. These
ADR 0014 access, restart and recursion choices still await 4th-edition verification.

### Character data restrictions

STRING/WSTRING capacities use `[n]` with an integer literal, 1–1,024 (default 80);
`STRING(n)` is rejected. Single-byte data uses ISO/IEC 8859-1 code units; wide data
uses UTF-16 code units, so a surrogate pair occupies two units. Physical line
breaks in literals are rejected. Constants exceeding a destination's capacity
are compile errors; dynamic stores truncate without a fault. Length does not
participate in type identity, including in-outs. CHAR → STRING and WCHAR → WSTRING
are the only implicit character conversions. Comparisons and MIN/MAX/LIMIT use
code-unit ordering with a prefix first; SEL/MUX use the ADR 0013 common type.
String functions use 1-based positions (INSERT permits zero), clamp lengths past
end, and fault on invalid positions/negative lengths. Results hold up to 1,024
code units before storage. String conversions use the monitor format and follow the current typed-literal rules
(decimal-point reals, unsigned based literals, and only the first duration component
may overflow). TIME accepts `us`/`ns`, truncating toward zero after an exact range
check. Conversions accept
all target literal prefixes, rejecting invalid or out-of-range text with
runtime.invalid-value. String functions/conversions execute at run time and are
not constant initializer expressions. Arrays and structures may contain strings. These decisions follow the 3rd edition
and secondary sources, pending 4th edition verification (ADR 0015).

## Array restrictions (ADR 0015)

Bounds must be constant integers fitting DINT. Each array has at most three
dimensions and 10,000 elements; a variable has at most 10,000 scalar leaves.
Arrays support elementary/string/enumeration/subrange, nested-array and structure elements.
Arrays support copied inputs/outputs, whole function results and in-out aliases.
Open dimensions (`ARRAY[*, ...]`) are allowed only directly in VAR_IN_OUT, with
all dimensions open and a matching actual rank/element type. LOWER_BOUND and
UPPER_BOUND return actual bounds as DINT; the dimension is a constant from 1 to
the rank. Constant arrays and whole-array comparisons remain unsupported.
Inline arrays of standard and user function block instances are supported in
PROGRAM/FB VAR, including indexed formal calls, output bindings, public port
access, independent state and cold reset. One timer/counter variant is selected
per declaration (ADR 0014/0015). Instances cannot be values, constants,
temporaries, function locals or parameters/results; instance array initializers,
named instance-array types and function blocks inside structures or nested value
arrays are unsupported
([ADR 0024](adr/0024-function-block-instance-array-forms.md), extending ADR 0015).
Inline multidimensional instance arrays remain supported.
Monitor paths include standard elements and user members.
Whole-array MOVE/SEL/MUX for value arrays require equivalent bounds and element types,
including exact subrange limits; only string capacities are excluded from equivalence. Missing
initializer elements use their type defaults. These rules follow ADR 0015's
3rd-edition-based decisions, pending 4th edition verification.

## Structure restrictions (ADR 0015)

Structures support elementary/string/enumeration/subrange, nested structure and
array members, member defaults, partial nested initializers, arbitrary access
chains and whole-structure assignment/MOVE/SEL/MUX by name equivalence. Direct
and indirect containment cycles are compile errors. A variable has at most 10,000
scalar leaves. Function block members, aggregate constants, whole-structure
comparisons, OVERLAP and relative addresses remain unsupported. Copied
input/output parameters, in-out aliases and whole function results are supported. Scalar members support monitor writes/forces; PLCopen XML preserves
nested declarations and initial values. These decisions follow ADR 0015's
3rd-edition-based rules, pending 4th edition verification.

## Restart semantics

| Operation                        | Unqualified / NON_RETAIN | RETAIN                | State afterward |
| -------------------------------- | ------------------------ | --------------------- | --------------- |
| STOP → RUN (resume)              | Kept                     | Kept                  | RUN             |
| Warm restart / acknowledge fault | Initialized              | Kept                  | STOP            |
| Page reload                      | Initialized              | Restored from browser | STOP            |
| Cold reset / program load        | Initialized              | Initialized           | STOP            |

Warm restart is allowed in every state; emergency stop remains an overlay until
released. FAULT has no direct transition to RUN. Retained counters, edge detectors
and bistables keep ports and private edge state; timers reset and references become
NULL. Browser persistence uses complete records matched by path, scalar type and
exact block variant; missing/mismatched paths produce warnings and initial values.
The last second of changes can be lost on reload. These are ADR 0016 restrictions
and implementation choices based on the 3rd edition; 4th edition verification is
still pending. PERSISTENT and retained timers remain unsupported.

## Method restrictions (ADR 0017)

Methods precede a function block's body; access defaults to PROTECTED. INTERNAL
covers the declaring namespace and descendants, or the project for global types. Methods have function-style local
storage and cannot declare instances, VAR_EXTERNAL or retention. VAR_TEMP is
limited to interface variables or arrays of them, reset on every call
([ADR 0023](adr/0023-interface-in-outs-and-temporaries.md)). They
cannot use the instance's VAR_IN_OUT or call its body through THIS. Member instances
and their indexed elements can be called through THIS; bounds faults identify the
member array in the instance path. Recursion is
rejected conservatively across methods, functions and block bodies. These rules
follow the 3rd edition and project restrictions, pending 4th edition verification.

## Class restrictions (ADR 0017)

CLASS has VAR/VAR_EXTERNAL and methods, with no body, parameter sections, VAR_TEMP
or AT. Instances follow the function block placement rules, including globals and
inline arrays; they cannot be called, initialized, CONSTANT, parameters, structure
members or function/method locals. Containment cycles are rejected. Access defaults
to PROTECTED and is checked by type; monitoring ignores it. RETAIN/NON_RETAIN work
for class instances and members. TC6 carries classes as empty function blocks with
exact text in the source extension. Instance references and namespaces are supported. These are 3rd-edition-based semantics and project
restrictions; 4th-edition verification remains pending.

## Inheritance restrictions (ADR 0017)

FUNCTION_BLOCK and CLASS extend only their own kind, with single inheritance and
no cyclic or FINAL base. All sections and methods are inherited, including private
storage. PRIVATE members are accessible only in the declaring type; PROTECTED
members also in descendants. Overrides require OVERRIDE and identical access,
parameter names/sections/types/order and result type; PRIVATE/FINAL methods cannot
be overridden. Override and interface signatures use resolved type equivalence
(ADR 0015): aliases match their bases, subranges match by base and limits whether
named or anonymous, and string capacities do not affect type identity. Structures
and enumerations remain nominal; a subrange does not match its base type.
Dynamic binding includes implicit and explicit THIS calls, and the
recursion graph conservatively includes all descendant overrides.

SUPER.M() selects a concrete, accessible base method. SUPER() takes no arguments
and is confined to a derived block's body. Empty/comments-only derived bodies
inherit; statements replace the base body, including a lone RETURN. Abstract
methods have no statements and require an abstract type and non-private access.
Concrete types implement all abstract methods; abstract types cannot be instantiated.
ABSTRACT with FINAL and abstract function blocks with body statements are rejected.
These follow the 3rd edition and project restrictions, pending 4th edition checks.

## Interface restrictions (ADR 0017)

Interfaces contain public prototypes only and may extend several interfaces, with
identical signatures for shared method names. Concrete classes and function blocks
implement every prototype with PUBLIC methods. Shared prototypes and implementations
use the same signature rule as overrides above, including parameter names, sections,
order and result type. Interface variables support NULL,
identity equality, compatible interface/instance/THIS assignment and dynamic method
calls. They cannot be CONSTANT, located, dereferenced, called as bodies or used to
access instance fields. Persistent storage is required for an instance target.

Assignment attempt (`?=`) is supported between interface variables and references
to user block/class instances, with NULL also allowed as source. It binds when the
actual type implements the target interface or derives from the reference target,
and otherwise clears the target without a fault. `a := r^` binds an implementing
instance and faults on NULL. Namespace access and INTERNAL interface headers
are supported. Dynamic
recursion edges include every implementing method, rejecting composite forwarding
cycles conservatively. These follow the 3rd edition and project restrictions;
4th-edition verification remains pending.

## Namespace restrictions (ADR 0017)

One declaration per source may be wrapped in a dotted NAMESPACE; nested blocks
and namespaced configurations are rejected. USING imports direct declarations
of named namespaces. Simple names search own/enclosing namespaces nearest first,
then imports plus globals with ambiguity detection; qualified names are absolute.
INTERNAL declarations require a namespace and are accessible only in it and its
descendants. INTERNAL members of global types remain project-wide. Namespace
roots reserve project names, declaration names cannot equal namespaces, and
standard simple names stay reserved. Structure fields may reuse visible type
names while still reserving namespace roots. TC6 names/references are qualified and exact
source text survives exchange. Library project management is outside this scope.
These follow the 3rd edition and project restrictions; 4th-edition verification
remains pending.
