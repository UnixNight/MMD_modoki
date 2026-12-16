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
| カメラ・照明 | カメラキーと外部親、ライトの色・向きに対応。平行投影は透視投影になる。モデルごとに異なる輪郭線倍率は選択モデルの倍率に統一する。 |
| アクセサリ | `.x` または [VAC の 2 行目](https://github.com/jstzwj/MikuDanceStudio/blob/f58bd6ec2cf76026f570f4e55eb88b23608ef854/src/render/accessory.cpp#L455-L480) の `.x` を開く。位置・回転・倍率・表示・不透明度と加算合成を変換。表示中の親が一意ならその親を使う。複数なら保存フレームの親で固定。影の有無も保存フレームで固定。 |
| 物理・描画 | 物理の有効状態、床、重力方向・加速度と 0002 の重力キーを反映。動作モードの違い、重力ノイズ、セルフシャドウのモード・距離、MME は再現しない。 |
| 素材・出力 | 有効な音声と背景、出力寸法、現在フレーム、再生範囲、ループを反映。背景は動画優先の 1 枚。動画のデコードは既存の再生環境に依存。 |

## 検証

- [生成 fixture](../test/fixtures/pmm.ts) で 0001 / 0002、疎なキー ID、同一モデルの別個体、外部親、補間、欠損・破損時の挙動を単体検証。
- [任意の参照テスト](../src/project/pmm-reference.test.ts) は MMD 9.32 x64 同梱の 0001 サンプル 3 件と [nine-sync-core の 0002](https://github.com/sen-trie/nine-sync-core/blob/master/assets/kagamine.pmm) で計 24 個体とシーン各部の解析を確認。前者は `local-references/pmm-v1/` に PMM と PMD ファイル名をキーにした `metadata.json`（`bones`、`morphs`、`ik` の配列）、後者は `local-references/pmm-v2/kagamine.pmm` を置く。未配置ならスキップする。このテストは解析のみ。モデルの読込と描画の比較は後述の Electron E2E で行う。
- [Electron E2E](../test/e2e/pmm-import.spec.ts) は配布可能なテスト素材で確認。0002 の読込、ボーン・カメラ・アクセサリ表示、編集、破損 PMM 拒否、元ファイル保護、保存・再読込に成功。0001 のドロップでは既存の照明編集を保ち、新規ウィンドウで保存フレームとボーン値を確認。Windows の Node.js 22.16.0 では Playwright の同期ロード時に PostCSS で初期化が止まり、`$env:PLAYWRIGHT_FORCE_ASYNC_LOADER='1'` を設定して実行した。

## 英語版 MMD 9.32 x64 同梱サンプルでの比較

本家で開いて再生した英語版の 3 ファイルと同一の配布データを、Electron / WebGPU の「プロジェクト読込」から開いた。モデル数には照明を動かす頂点数ゼロのダミーボーン 2 体を含む。日本語版とはアクセサリ数が異なる。

| PMM | モデル | アクセサリ | 本家と照合した箇所 |
| --- | ---: | ---: | --- |
| sample.pmm | 3 | 28 | 0 の暗い青色照明、395 付近の金属反射とステージ画面 |
| sample(AllStar).pmm | 11 | 28 | 0 の配置と照明、502 付近の表情と髪の揺れ |
| sample(follow_camera).pmm | 9 | 29 | 130 で上半身、295 で頭へ追従先が変化。134・324・590 付近の構図、550～680 のステージ消失 |

### 実装上の差

- PMM の光色はエディタの 0～2 の範囲へ変換。保存位置の補間結果を静的な照明設定にも入れる。取り込み時に `lighting.pmmLighting` を保存し、MMD 材質では [環境色を独立に加算](https://github.com/jstzwj/MikuDanceStudio/blob/f58bd6ec2cf76026f570f4e55eb88b23608ef854/src/render/model_renderers.cpp#L656-L673) する。乗算スフィアに [光色が二重に掛かる箇所](https://github.com/noname0310/babylon-mmd/blob/main/src/Loader/ShadersWGSL/mmdStandard.ts#L203-L209) は、この設定でのみ除く。
- PMD の base モーフはテーブル読取だけに使う。[重力](https://github.com/jstzwj/MikuDanceStudio/blob/f58bd6ec2cf76026f570f4e55eb88b23608ef854/src/physics/physics_frame.cpp#L241-L251) は方向の正規化と別に加速度を 10 倍する。例として PMM の 9.8 は Bullet の 98 になる。エディタの上限は 200。
- 最後のキーより後の停止位置もランタイムの再生時間に含める。再生時のカメラ親、照明、アクセサリはランタイムがカメラに渡した時刻を使う。カメラの切替時に直前の親で 1 回描画するのを避ける。
- 不透明度は表示ビットと独立に補間し、615 で 50%、680 で 0% になる。アルファテスト材質のフェード中はカットアウトとブレンドを併用。照明の [加算フラグ](https://github.com/jstzwj/MikuDanceStudio/blob/f58bd6ec2cf76026f570f4e55eb88b23608ef854/src/io/pmm_load_v1.cpp#L822-L828) は描画順と別にスロット順で読む。
- [画面取り込み](https://github.com/jstzwj/MikuDanceStudio/blob/f58bd6ec2cf76026f570f4e55eb88b23608ef854/src/render/frame_scene.cpp#L244-L303) は PMM のモード 1（全画面）と 2（中央 4:3）で `screen.bmp` を直前のビューポート画像に置き換える。テクスチャは 512×512 で共有。AVI 入力モードや別のレンダーターゲットに描く動画出力の再現は未対応。

### 再生確認の結果

3 件とも各 15 箇所のシークと 0～733 の連続再生を実施。全出演モデルの移動、約 30 フレーム/秒の進行、733 での停止を確認した。WebGPU の検証エラーは 0 件。follow_camera を 615 で別の `.mmdproj` に保存し、再読込後もカメラの追従先、半透明のステージ、画面取り込み、ライト 24 個の加算合成、停止位置が維持された。

AllStar の CPU プロファイルでは [カメラを共有する UtilityLayer の重複描画](https://forum.babylonjs.com/t/usage-of-camera-customrendertargets-when-using-utilitylayer/55659) とライト変更時の全材質の再評価が目立った。Babylon.js 9.2 の `Scene._renderForCamera` と `UtilityLayerRenderer.render` を確認し、ボーンギズモの 2 つの補助シーンでのみ `renderTargetsEnabled` を無効にした。通常シーンの描画先は維持する。PMM の色変更は babylon-mmd 1.2 の `MmdStandardMaterial` の getter で初回のみシェーダー定義が変わり、凍結されていない材質は `bindForSubMesh` で値が更新されるため、毎回の明示的な再構築を省いた。

この 2 点の修正前後で、AllStar の再生中に Playwright で観測した `requestAnimationFrame` は平均約 16 回/秒から約 40 回/秒になった。本家の FPS 表示は 60。測定方法が異なるため参考値であり、実際にモニターへ表示された枚数の比較ではない。

### 再確認

配布物を `local-references/mmd-932e/` に展開して [比較用テスト](../test/e2e/pmm-samples.spec.mjs) を実行する。タグまたは該当 PMM がないときはスキップ。元データと実測画像は Git に含めない。

```powershell
$env:PLAYWRIGHT_FORCE_ASYNC_LOADER = '1'
$env:MMD_PMM_TAG = 'local'
npm.cmd run test:e2e -- pmm-samples.spec.mjs
```

`local-references/pmm-comparison/<タグ>/` にシーク画像、連続再生中の画像、時刻とボーン位置を含む JSON を保存する。シークは物理の履歴を再現しないため、髪の比較には連続再生中の画像を使う。本家のレンダラーと比べて影、ステージの明暗、髪の揺れには差が残る。
