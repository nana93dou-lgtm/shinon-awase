# 心音あわせ

スマホを胸に当てて心音を録り、雑音を取り除き、人の心音と重ねてビートにするページです。録音は端末の中だけに保存されます。医療機器ではありません。

- `dsp.js` 心音の信号処理
- `app.js` 録音・ビート・画面
- `lame.min.js` [lamejs](https://github.com/zhuker/lamejs) 1.2.1（LGPL）。MP3の書き出しに使用

サーバーは不要で、GitHub Pages にそのまま置けます。マイクを使うには https が必要です。
