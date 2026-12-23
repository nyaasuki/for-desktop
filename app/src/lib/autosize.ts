/**
 * 输入框跟着内容变高。量内容高度要先把输入框压到 0，这一下外面的布局会跟着缩：
 * 聊天区变高（或者消息列表变矮）、滚动位置被浏览器往回收，看起来就像人往上翻了，之后不再贴底，最后几条消息被盖住。
 * 所以量的时候先垫一屏高的下外边距，外面只会变高不会变矮，滚动位置不动；量完马上拿掉，不会画出来。
 */
export function autosize(el: HTMLTextAreaElement, max = Infinity) {
  el.style.marginBottom = '100vh'
  el.style.height = '0px'
  const height = Math.min(el.scrollHeight, max)
  el.style.height = `${height}px`
  el.style.marginBottom = ''
}
