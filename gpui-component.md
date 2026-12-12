# gpui-component / GPUI Kit 調査メモ

調査日: 2026-12-12
対象: [longbridge/gpui-kit](https://github.com/longbridge/gpui-kit) main (`1bc793c`, 2026-12-12) / crates.io `gpui-kit 0.13.0`

## 1. 概要

- Longbridge（証券会社）が開発する GPUI 上のアプリケーションフレームワーク。Zed 公式ではない。ライセンス Apache-2.0（ドキュメント本文は CC BY 4.0 も併用）。
- 元は `longbridge/gpui-component` という UI コンポーネント集。現在はリポジトリ名が `gpui-kit` に変わり（旧 URL はリダイレクト）、`gpui-component` はその中の 1 crate になった。
- 自社の商用デスクトップアプリ Longbridge Pro で最初から使われている。
- デザインは shadcn/ui ベース（一部 Reui）。アイコンは Lucide。
- リリース頻度はほぼ週 1（0.8.0: 10/19 → 0.13.0: 12/07）。pre-1.0 で、マイナー版ごとに破壊的変更あり。
- crates.io ダウンロード数（累計）: gpui-component 約 119 万、gpui-base 約 103 万、gpui-kit 約 86 万。

## 2. crate 構成

```text
gpui-kit             アプリが依存する唯一の crate（GPUI 本体と下記を re-export）
├── gpui-base        スタイル無しの振る舞い・状態・基盤（Base UI 相当）
├── gpui-component   スタイル付きコンポーネント（shadcn 相当）
└── gpui-kit-assets  Lucide アイコン
gpui-shell           JavaScript 拡張ランタイム（別途追加）
gpui-webview         WebView 埋め込み（wry ベース、旧名 gpui-wry）
gpui-fps             FPS 計測
```

| crate | Rust 行数(概算) |
|---|---:|
| base | 182k |
| component | 143k |
| shell | 120k |
| kit | 31k |
| story（ギャラリーアプリ） | 39k |

GPUI 本体（約 117k 行）より大きい。

### 各レイヤの役割分担
- **gpui-base**: 「振る舞いは基盤が持ち、見た目はアプリが持つ」が設計方針。キーボード操作、フォーカストラップ、ポップアップ配置、仮想化、テキスト編集、アクセシビリティなどを担当する。色・余白・角丸などは持たない（例: `Button::new("save")` は高さも背景も持たない）。
- **gpui-component**: base の上に、テーマ・サイズ・バリアントを付けた完成品のコンポーネント。
- **gpui-shell**: 出荷済みの Rust ホストに、JS で書いたパネルやロジックを後から読み込ませる仕組み。JS エンジンは QuickJS（JIT 版 `quickjs-jit`）。権限（capability）は 1 つずつ明示的に付与する方式。

## 3. GPUI バックエンドの選択

| feature | 実体 | 用途 |
|---|---|---|
| `gpui-pre`（既定） | 公式 GPUI。0.13.0 は `gpui = "=0.3.0"` に固定 | Zed の GPUI に最も近い |
| `gpui-fast` | [longbridge/gpui-fast](https://github.com/longbridge/gpui-fast) 0.1.22。GPUI のフォークで描画・レイアウトを最適化、upstream と定期同期 | 大量のリスト・テーブルで性能が要る場合 |

- `gpui-pre-*` crate は、Zed が crates.io に定期公開していなかった時期の対策として、Zed の GPUI を毎週そのまま無改変で公開していたスナップショット。GPUI が独立して公式の 0.3.0 が出たため、現在は公式 crate に固定している（macros だけは `gpui-pre-macros` を使い、生成コードが `::gpui_kit::` 経由でバックエンドを参照するようにしている）。
- バックエンドを切り替えてもアプリ側のコードは同じ。`[patch]` も不要。
- 自分のアプリで `gpui` を直接使う場合は、GPUI Kit が固定しているバージョンに合わせる必要がある（揃っていないと `App` 型が 2 つ存在する状態になる）。

## 4. コンポーネント

ドキュメント化されているもので約 80 種類。

| 分類 | 主なもの |
|---|---|
| フォーム | Button, Input, Textarea, NumberInput, OtpInput, Checkbox, Radio, Switch, Toggle, Select, Combobox, Slider, ColorPicker, DatePicker, Calendar, TimeField, Rating, Form, Settings |
| ナビゲーション | Tabs, Sidebar, Menu, Breadcrumb, Pagination, Stepper, Command（コマンドパレット）, TitleBar, Toolbar, StatusBar |
| オーバーレイ | Dialog, AlertDialog, Sheet, Popover, HoverCard, Tooltip, Notification(Toast) |
| データ表示 | DataTable（行・列の両方を仮想化、列固定・リサイズ・ソート、数十万行対応）, Table, List, VirtualList（可変高）, Tree, DescriptionList, Chart, Plot, Badge, Tag, Avatar, Progress, Skeleton |
| 編集・テキスト | Editor（Tree-sitter / syntect、LSP の診断・補完・ホバー、20 万行）, TextView（Markdown / HTML、選択可能）, Diff, MessageScroller（チャットのログ表示向け） |
| レイアウト | Dock（パネル、ドラッグ可能なタブ、入れ子の分割、シリアライズ可）, Resizable, GridLayout, Accordion, Collapsible, GroupBox |
| その他 | WebView, Speech, Clipboard, Kbd, Carousel, Questionnaire |

- テーマ: プリセット 38 種（`themes/*.json` の 36 種 + Light / Dark）。JSON で独自テーマを定義できる。
- テキストのデータ構造は Rope（`ropey`）。
- i18n は `rust-i18n`（フランス語などのロケールを追加中）。
- アクセシビリティ: AccessKit 対応。ただし公式の比較表でも「Partial」と自己評価している。
- テスト: ヘッドレスウィンドウで実際のコンポーネントを描画し、ポインタ・キー入力を与えて、状態・フォーカス・レイアウト・a11y を検証できる。
- 対応環境: macOS / Windows / Linux。WASM は Partial、モバイル（iOS / Android）は実験段階。

## 5. 使い方

```toml
[dependencies]
gpui-kit = "0.13"
# 高速化版のバックエンドを使う場合:
# gpui-kit = { version = "0.13", features = ["gpui-fast"] }
```

```rust
use gpui_kit::component::button::*;
use gpui_kit::component::input::{Input, InputState};
use gpui_kit::component::*;
use gpui_kit::*;

struct Form { name: Entity<InputState> }

impl Render for Form {
    fn render(&mut self, _: &mut Window, _: &mut Context<Self>) -> impl IntoElement {
        div().v_flex().gap_2().p_4()
            .child(Input::new(&self.name))
            .child(Button::new("ok").primary().label("OK").on_click(|_, _, _| println!("clicked")))
    }
}

fn main() {
    gpui_kit::application()
        .with_assets(gpui_kit::assets::Assets)
        .run(|cx| {
            gpui_kit::init(cx); // コンポーネントを使う前に必ず呼ぶ
            gpui_kit::open_window(WindowOptions::default(), cx, |window, cx| {
                let name = cx.new(|cx| InputState::new(window, cx).placeholder("Name"));
                cx.new(|_| Form { name })
            })
            .detach_and_log_err(cx);
        });
}
```

（README と Input のドキュメントを元に組み立てたもの。ビルドは未検証。）

基本パターン:
- 状態を持つコンポーネント（Input, Editor, Table, Tree など）は、`XxxState` を `Entity` としてビューのフィールドに持ち、描画時に `Xxx::new(&state)` で表示する。
- 状態を持たないコンポーネント（Button, Label, Badge など）は、`RenderOnce` のビルダーとして使う。
- `gpui_kit::open_window` は、ルートに `Root`（ダイアログ・通知・ドロワーの描画層）を自動で配置する。

起動して確認できるもの:
- コンポーネントギャラリー: リポジトリで `cargo run`
- 個別の例: `cargo run -p example-dock`、`example-editor`、`system_monitor` など

## 6. 素の GPUI との関係

| | 素の GPUI | GPUI Kit |
|---|---|---|
| 標準コンポーネント | ほぼ無い（`div` から自作） | 約 80 種類 |
| テキスト入力 | 自作（公式 example だけで 918 行） | `Input` / `Textarea` / `Editor` |
| テーマ | 無い | 38 プリセット + JSON 定義 |
| バージョン | 0.3.0 | 0.13.0（GPUI 0.3.0 に固定） |

- 仮想化リストや a11y など、素の GPUI が持つ機能は Kit から re-export されるため、そのまま使える。
- GPUI Kit を Zed の GPUI 本体に取り込む予定は無い（FAQ に明記）。

## 7. 評価

**強み**
- Rust のネイティブ GUI としては、業務アプリ向けの部品（DataTable、Dock、Editor、Markdown/HTML 表示）が最も揃っている部類。
- 商用アプリで実際に使われている実績がある。
- base / component の 2 層構成なので、独自のデザインシステムを作りたい場合は base だけ使える。
- 依存が `gpui-kit` 1 つで済み、GPUI のバージョン合わせを Kit 側がやってくれる。
- 開発が非常に活発。AI コーディングエージェント向けの Skill（Claude Code プラグインを含む）も公式に提供している。

**弱み・注意点**
- 週 1 ペースでのリリースと破壊的変更。追従のコストが高い（例: 0.8 で `gpui-wry` → `gpui-webview` に改名）。
- GPUI 本体も pre-1.0 なので、不安定さが 2 段重なる。
- コード量が多い（base + component で約 32 万行）ため、ビルド時間とバイナリサイズが増える（Hello World で約 12MB）。
- a11y、WASM、モバイルは自己評価でも Partial。
- `gpui-fast` を選ぶと、Zed 公式ではないフォークに依存することになる。
- ビジュアルデザイナーは無く、UI はすべて Rust コードで書く。

**向いている用途**: トレーディングツール、管理画面、IDE 風のアプリなど、表・パネル・エディタを多用するデスクトップアプリ。素の GPUI を使うなら、ほぼ必須の選択肢。

## 8. ライセンス

| 対象 | ライセンス | 根拠 |
|---|---|---|
| ソースコード（gpui-kit / gpui-base / gpui-component / gpui-shell など、license 指定のある 8 crate すべて） | Apache-2.0 | 各 `Cargo.toml` の `license`、`LICENSE-APACHE` |
| ドキュメント中のコード例 | Apache-2.0 | `LICENSE-DOCS.md` |
| ドキュメントの文章・オリジナルの図（gpui-kit.com の docs / base / component / shell と中国語版） | Apache-2.0 に加えて CC BY 4.0 でも利用可 | `LICENSE-DOCS.md` |
| 同梱アイコン（Lucide、`gpui-kit-assets` 内） | ISC（crate 自体は Apache-2.0） | `crates/assets/LICENSE-LUCIDE` |
| GPUI 本体（依存） | Apache-2.0（Zed の表示を残して再配布） | README |
| デザインの元（shadcn/ui） | MIT | — |

- 商用利用・改変は自由。ソースの公開義務も無い。
- 配布時は Apache-2.0 の LICENSE / NOTICE と、Lucide（ISC）の著作権表示を含める。
- ドキュメントの文章を CC BY 4.0 で流用する場合は、「GPUI Kit」の表記、元ページへのリンク、CC BY 4.0 へのリンク、改変した旨の明記が必要。
- CC BY 4.0 の追加付与は、`LICENSE-DOCS.md` が追加されたリビジョン以降のドキュメントにのみ適用される。第三者が作成した素材は元のライセンスのまま。
- 未確認: `gpui-shell` が使う QuickJS 系 crate など、推移的な依存のライセンス。製品として配布する前に `cargo deny` / `cargo about` で確認すること。

## 9. 参考

- https://github.com/longbridge/gpui-kit （README、docs/ARCHITECTURE.md、website/docs/faq.md、website/docs/comparison.md、release-notes.md）
- https://gpui-kit.com
- https://docs.rs/gpui-kit
- https://crates.io/crates/gpui-kit
- https://github.com/longbridge/gpui-fast
