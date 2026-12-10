/// <reference types="vite/client" />
declare const __APP_VERSION__: string
/** 构建时配置的默认服务器地址（stoat.config.json），没配就是空字符串 */
declare const __DEFAULT_SERVER__: string
/** 国内中转入口（stoat.config.json 的 relayServer），没配是空的；网页端也是空的 */
declare const __RELAY_SERVER__: string
