import { ChakraProvider } from '@chakra-ui/react'
import type { AppProps } from 'next/app'
import { theme } from '../config/theme'

import 'slick-carousel/slick/slick.css'
import 'slick-carousel/slick/slick-theme.css'
import '../styles/globals.css'
import '../styles/datepicker.css'
import '../styles/sales.css'
import { Provider } from 'react-redux'
import { store } from '../state/store'
import dynamic from 'next/dynamic'
import Head from 'next/head'
import { useRouter } from 'next/router'
import Script from 'next/script'

// The Sales CRM's store and shell load only on /sales routes, and stay mounted
// across its pages so data is read from storage once, not on every navigation.
// Client-only: its data lives in the browser, so the server has nothing to render,
// and server-rendering it raced the chunk load and broke hydration under Turbopack.
const SalesRoot = dynamic(() => import('../features/sales/Shell').then((m) => m.SalesRoot), {
  ssr: false,
  loading: () => <div aria-busy="true" style={{ minHeight: '100dvh' }} />,
})

export default function App({ Component, pageProps }: AppProps) {
  const { pathname } = useRouter()
  const isSales = pathname === '/sales' || pathname.startsWith('/sales/')
  return (
    <Provider store={store}>
      <Head>
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="theme-color" content="#34296B" />
        <meta name="title" content="Perxels Design School" />
        <meta property="og:type" content="website" />
        <meta property="og:url" content="https://perxels.com/" />
        <meta property="og:title" content="Perxels Design School" />
        <meta property="twitter:card" content="summary_large_image" />
        <meta property="twitter:url" content="https://perxels.com/" />
        <meta property="twitter:title" content="Perxels Design School" />
        <meta
          property="twitter:description"
          content="With the aid of an experienced mentor and professionals, we provide design education to aspiring UI/UX designers and also help designers grow to expertise level by exposing them to real-life cases."
        />
        <meta
          property="twitter:image"
          content="https://res.cloudinary.com/dmwfd0zhh/image/upload/v1599151361/perxels/Main%20Images/perxels_v7pzod.png"
        />

        {/* /sales lets people pinch-zoom (WCAG 1.4.4); its inputs are 16px on phones,
            so iOS has no focus zoom for maximum-scale to suppress there. */}
        <meta
          name="viewport"
          content={
            isSales
              ? 'width=device-width, initial-scale=1'
              : 'width=device-width, initial-scale=1, maximum-scale=1'
          }
        />

        <title key="title">Perxels - Design School</title>
      </Head>
      {/* Ad and analytics tags are for the public site. The CRM is internal: these would send
          its page addresses (lead ids) and button clicks to Meta, Google and X, and slow every click. */}
      {!isSales && (
        <>
          <Script
            id="facebook-pixel-init-1"
            strategy="afterInteractive"
            dangerouslySetInnerHTML={{
              __html: `
                !function(f,b,e,v,n,t,s)
                {if(f.fbq)return;n=f.fbq=function(){n.callMethod?
                n.callMethod.apply(n,arguments):n.queue.push(arguments)};
                if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';
                n.queue=[];t=b.createElement(e);t.async=!0;
                t.src=v;s=b.getElementsByTagName(e)[0];
                s.parentNode.insertBefore(t,s)}(window, document,'script',
                'https://connect.facebook.net/en_US/fbevents.js');
                fbq('init', '821337219169131');
                fbq('track', 'PageView');
              `,
            }}
          />
          <noscript>
            <img
              height="1"
              width="1"
              style={{ display: 'none' }}
              src="https://www.facebook.com/tr?id=821337219169131&ev=PageView&noscript=1"
            />
          </noscript>
          <Script
            strategy="afterInteractive"
            src="https://www.googletagmanager.com/gtag/js?id=UA-176409924-1"
          />
          <Script
            strategy="afterInteractive"
            id="google-analytics"
            dangerouslySetInnerHTML={{
              __html: `
            window.dataLayer = window.dataLayer || [];
            function gtag() {
              dataLayer.push(arguments);
            }
            gtag("js", new Date());
      
            gtag("config", "UA-176409924-1");
            `,
            }}
          />

          {/* Facebook Pixel Code */}
          <Script
            id="facebook-pixel"
            strategy="afterInteractive"
            dangerouslySetInnerHTML={{
              __html: `
                !function(f,b,e,v,n,t,s)
                {if(f.fbq)return;n=f.fbq=function(){n.callMethod?
                n.callMethod.apply(n,arguments):n.queue.push(arguments)};
                if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';
                n.queue=[];t=b.createElement(e);t.async=!0;
                t.src=v;s=b.getElementsByTagName(e)[0];
                s.parentNode.insertBefore(t,s)}(window,document,'script',
                'https://connect.facebook.net/en_US/fbevents.js');
                fbq('init', '309688088029898'); 
                fbq('track', 'PageView');
              `,
            }}
          />
          {/* NoScript Fallback */}
          <noscript
            dangerouslySetInnerHTML={{
              __html: `
            <img
              height="1"
              width="1"
              style={{ display: 'none' }}
              alt=""
              src="https://www.facebook.com/tr?id=309688088029898&ev=PageView&noscript=1"
            />
            `,
            }}
          />

          <Script
            strategy="afterInteractive"
            id="twitter-universal"
            dangerouslySetInnerHTML={{
              __html: `!function(e,t,n,s,u,a){e.twq||(s=e.twq=function(){s.exe?s.exe.apply(s,arguments):s.queue.push(arguments);
            },s.version='1.1',s.queue=[],u=t.createElement(n),u.async=!0,u.src='//static.ads-twitter.com/uwt.js',
            a=t.getElementsByTagName(n)[0],a.parentNode.insertBefore(u,a))}(window,document,'script');
            // Insert Twitter Pixel ID and Standard Event data below
            twq('init','o62eq');
            twq('track','PageView');`,
            }}
          />
        </>
      )}

      <ChakraProvider theme={theme}>
        {isSales ? (
          <SalesRoot>
            <Component {...pageProps} />
          </SalesRoot>
        ) : (
          <Component {...pageProps} />
        )}
      </ChakraProvider>
    </Provider>
  )
}
