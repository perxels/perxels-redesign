import { Head, Html, Main, NextScript } from 'next/document'

// Exists only to declare the page language: screen readers pick their voice and
// pronunciation from <html lang>, and without it they guess (WCAG 3.1.1).
export default function Document() {
  return (
    <Html lang="en">
      <Head />
      <body>
        <Main />
        <NextScript />
      </body>
    </Html>
  )
}
