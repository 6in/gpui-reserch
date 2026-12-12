# GPUI 調査メモ

調査日: 2026-12-12
対象: [zed-industries/gpui](https://github.com/zed-industries/gpui) main (`2935852`, 2026-12-11) / crates.io `gpui 0.3.0`

## 1. 概要

- Zed エディタ用に作られた Rust の GPU アクセラレーテッド UI フレームワーク。ライセンス Apache-2.0。
- 2026-12-09 に Zed 本体リポジトリから独立リポジトリへ分離。同時に `0.3.0` を crates.io に公開、ドキュメントサイト [gpui.rs](https://gpui.rs) 開設。
- Zed 本体は現在 git rev 固定で外部依存として取り込んでいる（`zed/Cargo.toml` で `gpui = { git = ".../gpui", rev = "66c3bc7..." }`）。
- 対応: macOS / Windows / Linux (Wayland, X11) / Web (WASM)。iOS は experimental。
- pre-1.0。破壊的変更あり。MSRV 保証なし（最新 stable を追従、リポジトリは `rust-toolchain = 1.100.0`、edition 2024）。
- ガバナンス: Zed 社がコアのマージ権を保持。新機能・設計変更は GitHub Discussion から開始するルール。

## 2. リポジトリ構成

| crate | 行数(概算) | 役割 |
|---|---:|---|
| `gpui` | 117k | コア（App/Entity/Window/Element/Style/Text/Keymap/Scene） |
| `gpui_platform` | 6.7k | OS 毎のバックエンドを選んで `application()` を返すファサード |
| `gpui_platform_{macos,windows,linux,web,ios,apple}` | 計 59k | 各 OS のウィンドウ・入力・テキストシステム |
| `gpui_renderer_wgpu` | 7.3k | Linux / Web 用レンダラ（Vulkan / GL / WebGPU / WebGL2） |
| `gpui_renderer_d3d11` | 3.5k | Windows 用レンダラ |
| `gpui_scheduler` | 3.4k | executor / スケジューラ（テスト用決定的クロック含む） |
| `gpui_macros`, `refineable`, `sum_tree`, `http_client` 等 | — | 補助 |

macOS は Metal 直叩き。0.3.0 以降の Unreleased で crate 名が `gpui_macos` → `gpui_platform_macos` 等に改名予定（破壊的変更）。

## 3. プログラミングモデル

### 3.1 状態: Entity
- 状態はすべて `App` が所有。ユーザーは `Entity<T>`（参照カウント付きハンドル）だけを持つ。
- `cx.new(|cx| T)` で生成、`entity.read(cx)` / `entity.update(cx, |t, cx| ..)` でアクセス。
- update 中に同じ entity を再入すると panic（RefCell 的な実行時借用チェック）。
- 循環は `WeakEntity` で切る。
- 変更通知: `cx.notify()`（再描画・observe 発火）と `cx.emit(Event)`（`EventEmitter<E>` 経由の型付きイベント、`cx.subscribe` で受信）。コールバックは最外 update 終了後に遅延実行。
- `Subscription` は drop で解除、`.detach()` で entity 生存期間まで維持。
- 要素ローカル状態は `window.use_state` / `use_keyed_state`（フック的だが呼び出し位置 + 要素パスで識別）。

### 3.2 Context
| 型 | 用途 |
|---|---|
| `App` | ルート。ウィンドウ生成、グローバル状態、キーバインド |
| `Context<T>` | entity 単位。`notify` / `emit` / `observe` / `subscribe` / `spawn`。`Deref<Target=App>` |
| `Window` | context ではない。フォーカス・入力・レイアウト状態。`(window, cx)` の順で渡す慣習 |
| `AsyncApp` / `AsyncWindowContext` | `cx.spawn` / `cx.spawn_in` の async クロージャ内で `.await` を跨いで保持可能 |

### 3.3 描画: View と Element
- **View** = `Render` を実装した entity。毎フレーム `render(&mut self, window, cx) -> impl IntoElement` で要素木を構築。仮想 DOM の diff はなく、再描画はルートビューから（`cx.notify()` されたビューのみ再構築、他はキャッシュ再生）。
- **`RenderOnce`** = 状態を持たない使い捨てコンポーネント（`#[derive(IntoElement)]`）。
- **`Element` トレイト**（低レベル）: `request_layout` → `prepaint` → `paint` の 3 フェーズ。各フェーズの状態を関連型で受け渡す。
- 組み込み要素: `div`, `text`, `img`, `svg`, `canvas`, `list`, `uniform_list`（仮想化）, `anchored`, `deferred`, `surface`, `container_query` 等。
- レイアウト: [Taffy](https://github.com/DioxusLabs/taffy) による Flexbox / Grid。
- スタイル: Tailwind 風メソッドチェーン（`.flex().gap_2().px_4().bg(rgb(..)).rounded_md()`）。`.when()` / `.when_some()` で条件付与。
- 入力: `cx.listener(|this, ev, window, cx| ..)` でビュー自身を受け取るハンドラ化。クリック等には `.id()` 必須。

### 3.4 Action / Keymap / Focus
- `actions!(ns, [Increment, Decrement])` で型付きアクション定義。キーバインドはコンテキスト付き keymap で dispatch。
- `FocusHandle` / `Focusable` によるフォーカス管理、tab stop。

### 3.5 非同期
- フォアグラウンド（UI スレッド）executor と `BackgroundExecutor`。`cx.spawn(async move |this, cx| ..)` は `WeakEntity` を受け取る。
- `Task` は drop でキャンセル、`.detach()` で放置。

### 3.6 テスト
- `#[gpui::test]` / `TestAppContext`。スケジューラが決定的で、時間はテストが進めた分だけ進む。入力のシミュレート、property test (`#[gpui::property_test]`)、ヘッドレスレンダラでスクリーンショットテスト可。
- `leak-detection` feature で entity ハンドルのリーク検出。

### 3.7 その他
- アクセシビリティ: AccessKit 0.25 統合。`.role()`, `.aria_label()`, `.aria_toggled()` 等。
- IME 対応、カスタムシェーダ、Native View 埋め込み（AppKit）、Wayland layer-shell、`hot-reload` feature（subsecond / dioxus-devtools 利用）、インスペクタ。

## 4. レンダリングパイプライン

1. ルートビューの `render` で要素木構築
2. Taffy でレイアウト計算（`request_layout`）
3. `prepaint`（ヒットテスト領域・スクロール等の確定）
4. `paint` で `Scene` にプリミティブを積む: `Shadow` / `Quad` / `Path` / `Underline` / `MonochromeSprite`（グリフ）/ `SubpixelSprite` / `PolychromeSprite`（画像・絵文字）/ `Surface` / `NativeView`
5. 種類・テクスチャ単位でバッチ化（`PrimitiveBatch`）し、Metal / D3D11 / wgpu でインスタンス描画。グリフ・画像はアトラス (`etagere`) にキャッシュ。

目標は 120fps。即時モード風の「毎フレーム要素木を作る」API だが、状態は保持モード（Entity）というハイブリッド。

## 5. 最小コード

```toml
[dependencies]
gpui = "0.3"
gpui_platform = { version = "0.3", features = ["wayland", "x11"] } # Linux は最低どちらか必須
```

```rust
use gpui::{App, Bounds, Context, Window, WindowBounds, WindowOptions, div, prelude::*, px, rgb, size};
use gpui_platform::application;

struct Counter { count: i32 }

impl Render for Counter {
    fn render(&mut self, _w: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        div()
            .flex().flex_col().gap_2().size_full()
            .justify_center().items_center()
            .bg(rgb(0x202020)).text_color(rgb(0xffffff))
            .child(format!("count = {}", self.count))
            .child(
                div().id("inc").px_4().py_1().bg(rgb(0x3060ff)).rounded_md()
                    .child("+1")
                    .on_click(cx.listener(|this, _, _, cx| {
                        this.count += 1;
                        cx.notify();
                    })),
            )
    }
}

fn main() {
    application().run(|cx: &mut App| {
        let bounds = Bounds::centered(None, size(px(400.), px(300.)), cx);
        cx.open_window(
            WindowOptions { window_bounds: Some(WindowBounds::Windowed(bounds)), ..Default::default() },
            |_, cx| cx.new(|_| Counter { count: 0 }),
        )
        .detach_and_log_err(cx);
        cx.activate(true);
    });
}
```

（公式 `hello_world.rs` を元にした構成。本環境では Linux 用システムライブラリが無いためビルド未検証。）

Linux 依存 (Debian/Ubuntu):
```sh
sudo apt install build-essential pkg-config libfontconfig-dev \
  libwayland-dev libxkbcommon-dev libxcb1-dev libxkbcommon-x11-dev libvulkan1
```

## 6. エコシステム

- **Longbridge gpui-component / GPUI Kit**: 約 80 コンポーネント。`gpui-base`（スタイル無し）+ `gpui-component`（スタイル付き）を `gpui-kit` でまとめる。0.13.0 (2026-12-07) は公式 `gpui =0.3.0` に固定。詳細は [gpui-component.md](./gpui-component.md)。
- **採用例**: Zed, Delta (Zed 社), GitComet, OpenLogi, Quiet.md など。
- [Awesome GPUI](https://zed-industries.github.io/awesome-gpui/) に一覧。

## 7. 他フレームワークとの比較（要点）

| | GPUI | iced | egui | Slint |
|---|---|---|---|---|
| モデル | 保持状態 + 毎フレーム要素木 | Elm アーキテクチャ | 即時モード | DSL (.slint) + 宣言的 |
| レイアウト | Flexbox/Grid (Taffy) | 独自 | 独自（簡易） | 独自 |
| 実績 | Zed（大規模エディタ） | COSMIC DE | ツール系多数 | 組込み・商用 |
| ライセンス | Apache-2.0 | MIT | MIT/Apache | GPLv3 / 商用 / Royalty-free |
| 標準ウィジェット | 少ない（div ベース、外部 crate 依存） | 有り | 有り | 有り |

## 8. 評価

**強み**
- Zed で実証された性能（テキスト描画・大量リスト・低レイテンシ）。
- Rust の所有権と相性の良い Entity モデル。ライフタイム地獄を回避しつつ共有状態を扱える。
- Tailwind 風 API で Web 経験者が書きやすい。
- 決定的テスト基盤が強力。
- 2026-12 の独立化でドキュメント・リリース運用（RELEASE_NOTES、crates.io 公開）が整った。

**弱み・注意点**
- pre-1.0 で破壊的変更が頻繁（0.3.0 直後の Unreleased だけで crate 改名、screen capture 削除、`WindowParams` 変更等）。
- 標準ウィジェットがほぼ無い（ボタン・テキスト入力も自作 or gpui-component 依存）。テキスト入力の example は 800 行超。
- entity の再入 panic など、借用違反が実行時エラーになる。
- 依存の不具合修正が fork 依存で、アプリ側の `[patch.crates-io]` が必要な場合がある。
- Web の multithreaded は nightly + COOP/COEP ヘッダが必要。
- MSRV 保証なし。

**向いている用途**: エディタ・IDE・ターミナル・データ密度の高いデスクトップアプリ。
**向かない用途**: 早く標準 UI を揃えたい業務アプリ（その場合 gpui-component 前提、あるいは Slint / Tauri 等）。

## 9. 参考

- https://github.com/zed-industries/gpui （README, RELEASE_NOTES.md, docs/src/*）
- https://gpui.rs / https://docs.rs/gpui
- https://github.com/longbridge/gpui-component / https://github.com/longbridge/gpui-kit
- [Rust UI Framework GPUI Goes Standalone](https://appdevelopermagazine.com/rust-ui-framework-gpui-goes-standalone/)
- [Zed splits GPUI Rust UI framework into its own repository — FOSSWire](https://fosswire.org/news/zed-splits-gpui-rust-ui-framework-into-its-own-repository)
- [The State of Rust GUI – The Good and Bad](https://weeklyrust.substack.com/p/the-state-of-rust-gui-the-good-and-bad)

## 関連メモ

- [gpui-component.md](./gpui-component.md): gpui-component / GPUI Kit
- [ime.md](./ime.md): 日本語入力 (IME) 対応
