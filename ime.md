# GPUI / GPUI Kit の日本語入力 (IME) 対応

調査日: 2026-12-12
対象: zed-industries/gpui main (`2935852`) / longbridge/gpui-kit main (`1bc793c`)

## 1. 仕組み

- アプリ側は `InputHandler`（`EntityInputHandler`）を実装する。macOS の `NSTextInputClient` に近い設計。
  - `selected_text_range` / `marked_text_range` / `text_for_range` / `replace_text_in_range` / `replace_and_mark_text_in_range` / `unmark_text` / `bounds_for_range`
- 範囲は UTF-16 オフセットで扱う。
- 未確定文字列（preedit）はアプリ側が marked text として描画する（on-the-spot 方式）。
- `prefers_ime_for_printable_keys` フックがある。変換中のキーをキーバインド（Vim の `jj` など）が横取りしないようにするためのもの。
- 素の GPUI には入力部品が無いため、上記をすべて自分で実装する必要がある（公式 example `input.rs` は 918 行）。
- GPUI Kit の `Input` / `Textarea` / `Editor` は、これを実装済み。テストもある（`crates/kit/tests/integration/input/composition.rs`）。
  - 未確定文字列の UTF-16 置換
  - 確定を 1 回の undo 単位にする
  - 変換キャンセルで undo 履歴を汚さない
  - など

## 2. プラットフォーム別の実装

| OS | API | 状況 |
|---|---|---|
| macOS | `NSTextInputClient`（`setMarkedText`, `insertText`, `firstRectForCharacterRange`, `attributedSubstringForProposedRange`, `characterIndexForPoint` など） | 最も完成度が高い。Zed の主要開発環境。 |
| Windows | IMM32（`WM_IME_STARTCOMPOSITION` / `WM_IME_COMPOSITION`, `ImmGetCompositionStringW`）。TSF は使っていない。 | 変換と確定は動く。候補ウィンドウの位置は `ImmSetCandidateWindow(CFS_CANDIDATEPOS)` で点だけを指定し、避ける領域（`CFS_EXCLUDE`）を指定していない。そのため、画面下端で候補が上に反転すると入力行に重なる。 |
| Linux X11 | XIM（`xim` crate、`PREEDIT_CALLBACKS` = on-the-spot） | fcitx5 / IBus は XIM 経由。XIM 自体が古く、IME 側の XIM 対応状況に左右される。 |
| Linux Wayland | `zwp_text_input_v3`（`PreeditString`, `CommitString`, `set_cursor_rectangle`） | コンポジタと IME の両方が text-input-v3 に対応している必要がある。`set_surrounding_text` / `DeleteSurroundingText` は未実装なので、再変換や前後の文脈を使う機能は効かない。content type は常に `Normal`。 |
| Web | 隠し要素に IME をミラーし、`compositionstart/update/end` と `beforeinput` を処理 | ブラウザの IME に依存。 |

## 3. Zed で報告されている日本語 IME の問題（GPUI 由来の可能性が高いもの）

| issue | 環境 | 内容 | 状態 |
|---|---|---|---|
| [zed#64850](https://github.com/zed-industries/zed/issues/64850) | Windows / MS-IME | 候補ウィンドウが上に反転すると入力行に重なる（上記 `CFS_EXCLUDE` 未指定が原因） | Open |
| [zed#40638](https://github.com/zed-industries/zed/issues/40638) | Windows / Google 日本語入力 | 英数キー（Shift+CapsLock）で IME をオン・オフできない | 報告あり |
| [zed#40300](https://github.com/zed-industries/zed/issues/40300) | Windows | 半角/全角キーが効かない、一部パネルで IME が使えない | Closed |
| [zed#61724](https://github.com/zed-industries/zed/issues/61724) | Windows | ターミナルで未確定文字列の幅が確定後と異なる | 報告あり |
| [zed#35537](https://github.com/zed-industries/zed/issues/35537) → #31337 | Linux X11 / fcitx5-mozc | 変換中の Enter が確定ではなく改行になる | 重複として Close |
| [zed#15409](https://github.com/zed-industries/zed/issues/15409) | Linux X11 / Google 日本語入力 | 入力した文字が消える | Not planned |
| [zed#28429](https://github.com/zed-industries/zed/pull/28429) (PR) | Wayland | 変換中に候補ボックスの位置がずれる | — |

macOS の Vim `jj` 問題などは、2026-03 に `prefers_ime_for_printable_keys` の追加で修正済み。

## 4. 評価

- **macOS**: 実用上問題なし。
- **Windows**: 入力・変換・確定はできる。ただし、候補ウィンドウの位置、英数キー・半角/全角キーの扱い、TSF 未対応（再変換、IME 側の文脈利用、一部の IME 機能）で、ネイティブアプリより劣る。日本語ユーザー向けの製品なら、事前の検証が必須。
- **Linux**: 環境依存が大きい。Wayland + fcitx5 が最も安定しやすい。X11 + XIM は IME によって不具合が出る。
- **GPUI Kit を使う場合**: 入力部品側の IME 処理は整っている。ただし OS 層（上記の制約）は GPUI 本体の問題なので、Kit では解決しない。

## 5. 導入前の確認項目

1. Windows: MS-IME と Google 日本語入力で、候補ウィンドウの位置（特に画面下端）、英数キー、半角/全角キー、再変換（変換キー）
2. Linux: GNOME / KDE の Wayland と X11、それぞれ fcitx5-mozc と IBus-mozc で、変換中の Enter、Esc、矢印キーの挙動
3. 変換中にアプリのキーバインド（Enter 送信、Esc で閉じる など）が誤って発火しないこと
4. 長い文節、サロゲートペア（𠮷 など）、絵文字を含む入力でのカーソル位置

## 6. 参考

- `gpui/crates/gpui/src/platform.rs`（`InputHandler`）、`gpui/crates/gpui/src/input.rs`
- `gpui/crates/gpui_platform_windows/src/events.rs`（IMM32）
- `gpui/crates/gpui_platform_linux/src/linux/{x11,wayland}/`
- `gpui/crates/gpui_platform_macos/src/window.rs`
- `gpui-kit/crates/kit/tests/integration/input/composition.rs`
- [herdr-app#1487](https://github.com/herdrdev/herdr-app/issues/1487)（Windows の候補ウィンドウ重なりの原因分析。第三者による）
