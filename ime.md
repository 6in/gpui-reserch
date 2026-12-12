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

## 3. Web (WASM) の詳細

実装: `gpui_platform_web/src/ime_mirror.rs`（618 行）、`events.rs`

### 仕組み
- `<body>` 直下に、隠した `<textarea>` を 1 つ置いてフォーカスし続ける（`position:fixed; top:0; left:0; 1px; opacity:0`）。描画自体は `<canvas>`。
- キャレット前後 512 UTF-16 単位の文書テキストを textarea にミラーする。IME の文脈参照、Backspace、オートコレクトを正しく動かすため。
- `compositionupdate` → `replace_and_mark_text_in_range(None, data, None)` で未確定文字列を反映。
- `compositionend` → `replace_text_in_range` + `unmark_text` で確定。
- 変換中は `keydown` / `beforeinput` / `input` を composition 系のハンドラに任せる（`is_composing` / `event.isComposing` で判定）。
- textarea への書き込みは 1 イベントループにつき 1 回にまとめる（書くたびに IME が再起動するため）。

### 日本語入力での問題点（ソースから判断）

| 項目 | 内容 | 影響 |
|---|---|---|
| 候補ウィンドウの位置 | textarea を画面左上 (0,0) に固定し、キャレット位置へ移動するコードが無い（`top`/`left` は初期化時のみ設定）。ブラウザは IME の候補・変換窓をフォーカス中の要素の位置に出す。 | デスクトップブラウザ（Windows MS-IME / Google 日本語入力、macOS 日本語 IM）で、候補ウィンドウがページの左上に出て入力位置と離れる可能性が高い。日本語入力では致命的に近い UX 問題。 |
| 文節情報 | `compositionupdate` の選択範囲を `None` で渡しており、ブラウザも DOM 経由では文節区切り・注目文節を公開しない。 | 未確定文字列は全体を 1 つの marked text として描画するだけ。変換中の文節（どこを変換しているか）が見えない。 |
| Enter の誤発火 | `keydown` はアプリのキーバインドへ dispatch した後に composing 判定をしている。`keyCode 229` の判定も無い。 | Safari は確定用の Enter を `compositionend` の後に通常の `keydown Enter` として送ることが知られている。その場合、確定のつもりの Enter で送信・改行などのアクションが発火する恐れがある（要実機検証）。Chrome / Firefox は変換中に `key:"Process"` を送るので影響は小さい見込み。 |
| 前提条件 | WebGPU か WebGL2 が必要。マルチスレッド版は nightly + COOP/COEP ヘッダが必要。 | IME とは別だが、配布環境の制約になる。 |

モバイル（Android / iOS のソフトウェアキーボード）は、ミラー方式・`inputmode`・オートコレクトの文脈など、かなり作り込まれている。
コード上の注力点はデスクトップの日本語 IME よりモバイル側にある。

### 実機検証（ヘッドレス Chromium、2026-12-12）

`crates/gpui_platform_web/examples/hello_web` の `input` サンプルを、nightly-2026-11-30 と trunk 0.22.2 でビルドして検証した。

- ブラウザ: Playwright 付属の Chromium（ヘッドレス）。WebGPU のアダプタが無いため、WebGL2（SwiftShader）にフォールバックした。
- IME 入力: CDP の `Input.imeSetComposition` / `Input.insertText` で再現（Chromium でハードウェア IME が通るのと同じ経路）。
- Enter の検証: サンプルに検証用として `enter` → `⏎` を挿入するキーバインドを一時的に追加。ブラウザごとのイベント順序は、合成イベントで再現した。
- スクリプト: [assets/ime-web/ime_test.js](./assets/ime-web/ime_test.js)

| # | 確認項目 | 結果 |
|---|---|---|
| 1 | IME の基準位置 | **問題あり（確認済み）**。入力中も確定後も、隠し textarea は `position:fixed; top:0; left:0`（2×2px）のまま動かない。キャレットは (≈95, 48) にある。実際のデスクトップ IME の候補ウィンドウは、この textarea の位置（ページ左上）に出る。 |
| 2 | 日本語の表示 | **サンプルのままでは □（豆腐）になる**。Web にはシステムフォントが無く、サンプルは英字フォントしか読み込まないため。IPA ゴシック（約 6MB）を `add_fonts` で追加すると正しく表示された。製品では CJK フォントの同梱か、動的ロード（`on_missing_glyphs`）が必須。 |
| 3 | 変換中の表示 | 未確定文字列は下線付きで表示される。変換中の文節（注目文節）を選択した状態でも見た目は同じで、文節の区別は出ない。 |
| 4 | 確定 | `Input.insertText` で「日本語」が正しく確定した。 |
| 5 | Enter（Chrome / Windows 型: `key:"Process"`, `isComposing:true`） | 問題なし。確定のみで、キーバインドは発火しない。 |
| 6 | Enter（`key:"Enter"`, `isComposing:true` で届く型） | **不具合**。キーバインドが先に発火して、未確定文字列「さ」が `⏎` で置き換わり、変換中の文字が消えた。`keydown` で composing 判定より先にキーマップへ dispatch しているため。この形でイベントを送るブラウザ（macOS の Chrome などが該当する可能性）では致命的。 |
| 7 | Enter（Safari 型: `compositionend` の後に `keydown Enter`, `isComposing:false`, `keyCode:229`） | **不具合**。「た」が確定した直後に、Enter のキーバインドも発火した（`た⏎`）。`keyCode 229` を見ていないため。送信ボタン付きのチャット欄なら、確定のつもりで送信される。 |

スクリーンショット:

![IME の基準位置](./assets/ime-web/composing-anchor.png)

![入力シーケンス](./assets/ime-web/sequence.png)

上から: 変換中 / 変換後 / 確定 / Chrome 型 Enter / isComposing 付き Enter（さ → ⏎ で消失）/ Safari 型 Enter（た⏎）。
CJK フォント無しの表示: [no-cjk-font.png](./assets/ime-web/no-cjk-font.png)

注意:
- ヘッドレスなので、OS の IME 候補ウィンドウ自体は描画されない。1 は、IME の基準になる要素の位置から判断している。
- 6・7 は実ブラウザのイベント順序を合成イベントで再現したもの。どのブラウザがどの順序で送るかは、実機での確認が必要。

### 修正の試作（2026-12-12）

パッチ: [patches/gpui-web-ime-anchor.patch](./patches/gpui-web-ime-anchor.patch)
- 対象: zed-industries/gpui `2935852` の `crates/gpui_platform_web` のみ
- 規模: 3 ファイル、+91 / -11

変更内容:
1. **IME の基準位置をキャレットに合わせる**
   - `ImeMirror::place_at` を追加。隠し textarea の `left` / `top` / `height` / `line-height` を書き換える。value や selection には触らないので、IME は再起動しない。同じ位置への書き込みは省く。
   - textarea に `padding:0; border:0; white-space:pre; overflow:hidden` を付け、内部のキャレットが 1 行のまま箱の中に収まるようにした。
   - `WebWindowInner::update_ime_anchor` を追加。`PlatformInputHandler::ime_candidate_bounds()` で位置を取得する（変換中は未確定文字列の先頭、それ以外はキャレット）。canvas の `getBoundingClientRect` を足して、ビューポート座標に変換する。
   - 位置の更新タイミング: `compositionstart`、`compositionupdate`、遅延 sync の後、毎フレームの描画後。
   - これまで何もしていなかった `PlatformWindow::update_ime_position` も実装した（`invalidate_character_coordinates` 経由の通知に対応）。
2. **IME が使ったキーをキーマップに渡さない**
   - `keydown` で、キーマップへの dispatch より**前**に次を判定するようにした。
     - `is_composing` / `event.isComposing` → `preventDefault` して終了（従来は dispatch の後に判定していた）
     - `keyCode == 229`（タッチ入力以外）→ dispatch せずに終了（Safari 型の、確定用 Enter への対策）
   - dispatch の後にあった、重複する composing 判定は削除。

検証（同じスクリプト、ヘッドレス Chromium）:

| 確認項目 | 修正前 | 修正後 |
|---|---|---|
| textarea の位置（ASCII 入力後） | (0,0) | (48,33)、h=30 = キャレット |
| 同（変換中） | (0,0) | (48,33) = 未確定文字列の先頭 |
| 同（確定後） | (0,0) | (120,33) = 「日本語」の後ろ |
| isComposing 付き Enter | 「さ」が消えて `⏎` | 「さ」が確定し、`⏎` は入らない |
| Safari 型 Enter | `た⏎` | `た` のみ |
| Chrome 型 Enter | 問題なし | 問題なし |

![修正前後の IME 基準位置](./assets/ime-web/anchor-before-after.png)

![修正後の入力シーケンス](./assets/ime-web/sequence-patched.png)

上から: 変換中 / 確定 / isComposing 付き Enter / Safari 型 Enter。

確認済み:
- `cargo test -p gpui_platform_web`（20 件、すべて成功）
- `cargo clippy --target wasm32-unknown-unknown -p gpui_platform_web`（警告なし）
- `cargo fmt --check`

未確認・残課題:
- 実際の OS の IME（MS-IME、Google 日本語入力、macOS の日本語入力）で、候補ウィンドウが実際にこの位置に出るか。ヘッドレスでは確認できない。
- 実機の Safari / Firefox / macOS の Chrome での Enter の挙動。
- 文節情報が無い問題は未対応（ブラウザの API の制約）。
- CJK フォントはアプリ側の対応が必要（パッチの範囲外）。
- 毎フレーム `ime_candidate_bounds()` を呼ぶコスト。入力欄にフォーカスがある時だけで、位置が同じならスタイルは書き換えないが、計測はしていない。
- upstream に出すなら、GitHub Discussion か issue を先に立てる必要がある（CONTRIBUTING の方針）。

### 評価
- 入力・変換・確定の基本動作はできる。
- ただしデスクトップブラウザでは、候補ウィンドウの位置ずれがほぼ確実に起きる構造なので、ネイティブ版（macOS / Windows）より日本語入力の体験は劣る。
- 対策の案: アプリ側ではなく `gpui_platform_web` の修正が必要。`InputHandler::bounds_for_range` で得たキャレット位置へ textarea を `transform` で移動させる、など。upstream への PR か、フォークしての対応になる。

## 4. Zed で報告されている日本語 IME の問題（GPUI 由来の可能性が高いもの）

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

## 5. Zed 内蔵ターミナルでの日本語入力

対象: zed-industries/zed main (`3eac46f`, 2026-12-11) の `crates/terminal_view/src/terminal_element.rs`（`TerminalInputHandler`）

ターミナルは GPUI の部品ではなく、Zed 側の実装。GPUI Kit にもターミナル部品は無い。

### 全 OS 共通の問題（ソースで確認）
| 項目 | 内容 | 影響 |
|---|---|---|
| 未確定文字列の描画 | セルのグリッドに並べず、`shape_line` で通常の文字列として重ねて描画（下線付き、背景で下の文字を隠す） | 全角 2 セル分の幅にならず、確定した瞬間に位置・幅がずれる（[#61724](https://github.com/zed-industries/zed/issues/61724)） |
| 折り返し | 1 行で描画するだけ | 長い未確定文字列は、行末を越えてはみ出す |
| 候補ウィンドウの位置 | `bounds_for_range` を `cell_width × UTF-16 の文字数` で計算 | 全角文字は 1 文字で 2 セル使うため、IME が文節の位置を問い合わせると実際の半分の位置を返し、候補ウィンドウがずれる |
| 再変換・文脈 | `text_for_range` が常に `None` | 再変換や、IME が前後の文脈を使う機能は効かない |
| 文節の表示 | `replace_and_mark_text_in_range` の `new_marked_range` を無視 | 変換中の文節（注目文節）の区別が無い |

### OS 別
| OS | 状況 |
|---|---|
| macOS | [#9900](https://github.com/zed-industries/zed/issues/9900)（未確定文字列が表示されない）は、PR #29879「terminal: Implement basic Japanese IME support on macOS」で対応済み。実用水準だが、上の共通の問題は残る。 |
| Windows | 共通の問題に加えて、GPUI の IMM32 の制約（候補位置を点でしか指定しない）がそのまま乗る。[#64850](https://github.com/zed-industries/zed/issues/64850)（候補が入力行に重なる、Open）、[#56149](https://github.com/zed-industries/zed/issues/56149)（中国語 IME で候補が画面上部に出る、Not planned）。 |
| Linux | ターミナル固有の報告は見つからなかった。共通の問題と、XIM / text-input-v3 の制約（2 章）はそのまま当てはまる。 |

### 支障が出やすい場面
- 長い文を一度に変換する（はみ出し、候補位置のずれ）
- 行末の近くで変換する
- Windows で、画面の下の方で入力する（候補ウィンドウが反転して重なる）

いずれもソースと issue からの判断で、実機での確認はしていない。

## 6. 評価

- **macOS**: 実用上問題なし。
- **Windows**: 入力・変換・確定はできる。ただし、候補ウィンドウの位置、英数キー・半角/全角キーの扱い、TSF 未対応（再変換、IME 側の文脈利用、一部の IME 機能）で、ネイティブアプリより劣る。日本語ユーザー向けの製品なら、事前の検証が必須。
- **Linux**: 環境依存が大きい。Wayland + fcitx5 が最も安定しやすい。X11 + XIM は IME によって不具合が出る。
- **Web (WASM)**: IME の基準が左上に固定される、Safari 型や isComposing 付きの Enter でキーバインドが誤発火する、CJK フォントの同梱が必要、の 3 点を確認した。日本語ユーザー向けには `gpui_platform_web` の修正が前提（3 章）。
- **Zed 内蔵ターミナル**: エディタ部分より劣る。未確定文字列の幅・折り返し、候補位置のずれが全 OS 共通（5 章）。
- **GPUI Kit を使う場合**: 入力部品側の IME 処理は整っている。ただし OS 層（上記の制約）は GPUI 本体の問題なので、Kit では解決しない。

## 7. 導入前の確認項目

1. Windows: MS-IME と Google 日本語入力で、候補ウィンドウの位置（特に画面下端）、英数キー、半角/全角キー、再変換（変換キー）
2. Linux: GNOME / KDE の Wayland と X11、それぞれ fcitx5-mozc と IBus-mozc で、変換中の Enter、Esc、矢印キーの挙動
3. 変換中にアプリのキーバインド（Enter 送信、Esc で閉じる など）が誤って発火しないこと
4. 長い文節、サロゲートペア（𠮷 など）、絵文字を含む入力でのカーソル位置

## 8. 参考

- `gpui/crates/gpui/src/platform.rs`（`InputHandler`）、`gpui/crates/gpui/src/input.rs`
- `gpui/crates/gpui_platform_windows/src/events.rs`（IMM32）
- `gpui/crates/gpui_platform_linux/src/linux/{x11,wayland}/`
- `gpui/crates/gpui_platform_macos/src/window.rs`
- `gpui/crates/gpui_platform_web/src/{ime_mirror,events}.rs`
- `gpui-kit/crates/kit/tests/integration/input/composition.rs`
- `zed/crates/terminal_view/src/terminal_element.rs`（`TerminalInputHandler`）
- [herdr-app#1487](https://github.com/herdrdev/herdr-app/issues/1487)（Windows の候補ウィンドウ重なりの原因分析。第三者による）
