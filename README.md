# Three.js 描画ベンチマーク

Three.js r187で、同じ個数の立方体を描画したときのWebGLとWebGPUのFPSを比べます。
[デモ一覧](https://ics-creative.github.io/250501_threejs_webgpurenderer/)・[WebGPU対応のThree.jsのはじめ方](https://ics.media/entry/250501/)

## 同じ条件で測る

1. デモ一覧で「立方体の個数」を「20,000」にします。

   ![立方体の個数を20,000に設定したデモ一覧](./images/choose-count.png)

2. 比べたい描画方法とWebGL・WebGPUの列が交わる「計測する」を開きます。BundleGroupはWebGPU列にあります。
3. 結果画面で個数、平均FPS、描画方法、Three.jsのリビジョン、描画解像度を確認します。図はBundleGroupを解像度1280 × 720 pxで1回測った例で、平均は10.00 FPSです。

   ![BundleGroupで2万個を描画し、平均10.00 FPSと描画解像度が表示された結果画面](./images/bundle-result.png)

## 計測条件と集計

- 同じ端末・ブラウザー・ウィンドウサイズ・ズームを使います。
- 結果画面の描画解像度が揃っていることを確かめます。
- 計測中はタブを表示したままにします。
- ほかの重い処理は止めます。
- 記事と同じ集計では、各条件を5回ずつ測ります。
- 画面に出る平均FPSを小さい順に並べ、中央の値を取ります。

各計測ページのURLに `?count=20000` を付けると、2万個での平均FPSを測ります。たとえば、BundleGroupは `webgpu_bundle.html?count=20000` です。個数を指定しない場合は、約60 FPSで描画できる個数の目安を自動で探します。
