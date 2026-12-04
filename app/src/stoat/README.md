# stoat.js（复制自 for-web）

这个目录是 nyaasuki/for-web `packages/client/src/lib` 的原样复制（for-web 提交 c7183c9，MIT 许可，见 LICENSE），
只删掉了测试文件。它基于 Solid 的 signal 做响应式，React 这边通过 `src/lib/solid.ts` 的 `useSnapshot` 订阅。

更新方法：把 for-web 的同一目录整体复制过来覆盖，再跑 `npm run build` 看类型有没有变化。
不要在这里直接改逻辑；要改就先改 for-web，再同步过来，免得两边分叉。
