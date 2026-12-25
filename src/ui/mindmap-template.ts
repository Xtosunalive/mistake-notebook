/**
 * simple-mind-map 插件所需的 .smm.md 初始内容模板。
 * 对应反编译包中 QuickRecord.mindmapTemplate(t)。
 */
export function buildMindmapTemplate(t: string): string {
    return `---
path: ${t}.md
tags:
  - simplemindmap
---
> \u8BF7\u52FF\u4FEE\u6539\u9664YAML\u5916\u7684\u4EFB\u4F55\u4FE1\u606F
# metadata
\`\`\`metadata
N4IgNghgng9grgFxALnDA5gSwMYTAZQQCc5sE4iBTEAGhCJhiWVABMIEIVQFKAPZiAA8ABwB8gTgtAQUGBOhyEB6cbRD8REAHasUxOJTpxMW1BABGlAJwBGAEwRKAWmvWAzNnsAWAGas3ESwFYHAHZ/bGtKIMt3bE8ABi46IhwACwAVfmYdPRBMAGcAQTJMADdqZE88XOzMAFt0AFkIEW4AXxa6bGTMMFYqdRQAbTYOLhYQXgEUYXFAGLlAcr9ZBSV9QymTIO8ggDZWT3tY6wAOVg8TbDcTUOt7INjPJ1Z3WKtrd2UkzvTJ5Cy6VQ0jL8cgUiqUUBUwFV2iBOt1epR+sghiB2JxuOMMlNRGJAGBKgHpTQDccoAMjKWYmUBiMKmc8S2/gq9nM7hM5g8W0ZDMuJ0oFms2HYhxMcTeiRSX0yJGy/002gldDyhQQJTKEKhHS6PT6gwAuu1hmixhNBNj8cTSeTVqgts5LGZDu4ThB/KxYqcTNcIBBbPYtodKM4goctkFnJ4tgl6KLMT9ZSo+GppdHdHKQYqweVKpRobCNQjtS0dTq6AhkpQamUeKWRJBeFNsJBcrkcJZnMpsDB1J5MOhWtDiphKAB3dHEDS5TwwIg1dG5XBgSgADRQljoM7wlAAmkuVyWIEQULFEkwOGUD+MiKPqwuUPZ/c4i+f1LlL5vkO46BOu5h1IvkKeP1h1BfU9RmXEATH3DoIJRLcVGvW86E8FB3GhXJOBrMZVznGC+Dg4M6CgJCVxw5BHHcUDcgI5BLEsNoWiAA===
\`\`\`
# svgdata
\`\`\`svgData
\`\`\`
# linkdata
# textdata
`;
}
