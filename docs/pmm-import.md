# MikuMikuDance プロジェクトの取り込み

2026-12-15

## 開き方

「ファイル → プロジェクト読込」で `.pmm` を選ぶか、PMM を 1 ファイルだけドロップする。作業中のシーンを残したい場合はドロップを使うと別ウィンドウで開く。取り込んだキーはタイムラインで編集できる。最初の保存時に `.mmdproj` またはプロジェクト形式の `.json` の保存先を選ぶ。元の PMM は書き換えない。

PMM には登録キーが入っている。外部のモデル、テクスチャ、アクセサリ、音声、背景は別途用意する。モーション元の VMD は不要。素材を移動する場合は、PMM と一緒に `UserFile` 以下の配置を保つと参照を解決しやすい。

- 素材の検索は移動後の `UserFile` 配下、記録された絶対パスまたは PMM 基準の相対パス、PMM と同じディレクトリの同名ファイルを候補にする。URL や UNC は自動で開かない。
- モデルとアクセサリが見つからない場合は選び直せる。0001 では元のモデルと同じボーン・モーフ・IK テーブルが必要。解決できないときは現在のシーンを置き換える前に中止する。
- 0002 でモデルをスキップすると、そのモデルのキーも保存対象から外れる。参照先を直して元の PMM を開き直す。警告の詳細はアプリログの `project` を確認する。

## 調査と実装

[MMD 本体](https://sites.google.com/view/vpvp/) では、モデルごとのボーン・表情・表示／IK と、共通のカメラ・照明・アクセサリなどをフレームに登録する。[本家の操作調査](./mmd-keyframe-features-survey.md) と、MMD 9.32 x64 の挙動を目標にする [MikuDanceStudio](https://github.com/jstzwj/MikuDanceStudio) の [保存処理](https://github.com/jstzwj/MikuDanceStudio/blob/f58bd6ec2cf76026f570f4e55eb88b23608ef854/src/io/pmm_save.cpp)、[0001](https://github.com/jstzwj/MikuDanceStudio/blob/f58bd6ec2cf76026f570f4e55eb88b23608ef854/src/io/pmm_load_v1.cpp)・[0002](https://github.com/jstzwj/MikuDanceStudio/blob/f58bd6ec2cf76026f570f4e55eb88b23608ef854/src/io/pmm_load_v2.cpp) の読込処理を参照した。[PMM Editor の形式調査](https://github.com/hatoghx/pmm-editor/blob/main/docs-en/03-pmm-format.md) と実ファイルも照合した。以下は実装とサンプルから確認した範囲。

1. [reader](../src/project/pmm-reader.ts) は 30 バイトの署名、リトルエンディアンの整数・浮動小数点、固定長と長さ付きの文字列を読む。取り込み上限は 128 MiB、合計 200 万キー。文字列は日本語 Windows の CP932 として解釈する。別のコードページ、切り詰められた名前や同名ボーンでは対応付けに失敗することがある。
2. [model](../src/project/pmm-model.ts) は名前ごとの先頭レコードから追加キーの ID をたどる。ファイル内の並びと時系列は異なる。循環、重複、存在しない参照や未接続の追加キーを拒否する。0002 は名前表を内蔵する。0001 は [外部モデル](../src/project/pmm-assets.ts) から個数と名前を得る。PMD の base モーフもバイト位置を決めるために必要。
3. [scene](../src/project/pmm-scene.ts) はカメラ、照明、アクセサリ、再生・背景・物理設定を読む。0001 は末尾の拡張が途中の区切りで終了し得る。先頭カメラに親がない場合も後続の親テーブルは読む。0002 ではカメラキーごとに親を持つ。モデルの個体 ID はスロットから作り、後から登場する親や同じパスの別個体を区別する。
4. [変換](../src/project/pmm-import.ts) では起動直後の既定値を基にネイティブのプロジェクトを組み立てる。前のシーンのエフェクトや素材を継承しない。[project importer](../src/project/project-importer.ts) と [codec](../src/project/project-codec.ts) が通常どおり source animation と runtime を復元する。補間点は PMM の `x1,y1,x2,y2` から `babylon-mmd` 1.2.0 の [VMD loader](https://github.com/noname0310/babylon-mmd/blob/main/src/Loader/vmdLoader.ts) と同じ `x1,x2,y1,y2` へ並べ替える。カメラは注視点、ラジアン回転、符号付き距離、度単位の画角を使う。

## 変換の範囲

| 対象 | 扱い |
| --- | --- |
| モデル | PMX / PMD、描画順、ボーン、モーフ、表示・IK、物理切替を復元。登録したキーを優先し、未登録の編集姿勢やパネル選択は復元しない。モデルの同時外部親は 1 つまで。 |
| カメラ・照明 | カメラキーと外部親、ライトの色・向きに対応。平行投影は透視投影になる。 |
| アクセサリ | `.x` または [VAC の 2 行目](https://github.com/jstzwj/MikuDanceStudio/blob/f58bd6ec2cf76026f570f4e55eb88b23608ef854/src/render/accessory.cpp#L455-L480) の `.x` を開く。位置・回転・倍率・表示キーを変換。半透明は表示のみに簡略化し、親と影の有無は保存フレームの値で固定。 |
| 物理・描画 | 物理の有効状態、床、重力方向・加速度と 0002 の重力キーを反映。動作モードの違い、重力ノイズ、セルフシャドウのモード・距離、MME は再現しない。 |
| 素材・出力 | 有効な音声と背景、出力寸法、現在フレーム、再生範囲、ループを反映。背景は動画優先の 1 枚。動画のデコードは既存の再生環境に依存。 |

## 検証

- [生成 fixture](../test/fixtures/pmm.ts) で 0001 / 0002、疎なキー ID、同一モデルの別個体、外部親、補間、欠損・破損時の挙動を単体検証。
- [任意の参照テスト](../src/project/pmm-reference.test.ts) は MMD 9.32 x64 同梱の 0001 サンプル 3 件と [nine-sync-core の 0002](https://github.com/sen-trie/nine-sync-core/blob/master/assets/kagamine.pmm) で計 24 個体とシーン各部の解析を確認。前者は `local-references/pmm-v1/` に PMM と PMD ファイル名をキーにした `metadata.json`（`bones`、`morphs`、`ik` の配列）、後者は `local-references/pmm-v2/kagamine.pmm` を置く。未配置ならスキップする。参照ファイルのモデル読込・描画比較は行っていない。
- [Electron E2E](../test/e2e/pmm-import.spec.ts) は配布可能なテスト素材で確認。0002 の読込、ボーン・カメラ・アクセサリ表示、編集、破損 PMM 拒否、元ファイル保護、保存・再読込に成功。0001 のドロップでは既存の照明編集を保ち、新規ウィンドウで保存フレームとボーン値を確認。Windows の Node.js 22.16.0 では Playwright の同期ロード時に PostCSS で初期化が止まり、`$env:PLAYWRIGHT_FORCE_ASYNC_LOADER='1'` を設定して実行した。
