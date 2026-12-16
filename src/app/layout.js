import localFont from "next/font/local";
import "./globals.css";
import Footer from "./components/Footer";
import CookieConsent from "./components/CookieConsent";
import SiteHeader from "./components/SiteHeader";
import NavigationLoader from "./components/NavigationLoader";
import { SITE_DESCRIPTION, SITE_NAME, SITE_TAGLINE, SITE_URL } from "./lib/site";
import { SHARE_IMAGE } from "./lib/seo";

// Fonts from HTML mockup, served from ./fonts rather than fetched from Google
// Fonts at build time. The download failed often enough on the server to
// break deploys ("An error occurred in next/font"), and a build should not
// depend on a third-party network call. These are the same variable-weight
// latin files Google serves; the CSS variables are unchanged, so nothing that
// uses them changes.
const fraunces = localFont({
  variable: "--font-fraunces",
  src: [
    { path: "./fonts/Fraunces-latin.woff2", weight: "400 900", style: "normal" },
    { path: "./fonts/Fraunces-Italic-latin.woff2", weight: "400 900", style: "italic" },
  ],
  display: "swap",
  adjustFontFallback: "Times New Roman",
});

const inter = localFont({
  variable: "--font-inter",
  src: [{ path: "./fonts/Inter-latin.woff2", weight: "400 700", style: "normal" }],
  display: "swap",
  adjustFontFallback: "Arial",
});

const jetbrainsMono = localFont({
  variable: "--font-jetbrains-mono",
  src: [{ path: "./fonts/JetBrainsMono-latin.woff2", weight: "400 500", style: "normal" }],
  display: "swap",
  // Only small labels use it, none of them the first thing a visitor reads, so
  // it should not compete with the display and body fonts for the first
  // bytes.
  preload: false,
  fallback: ["ui-monospace", "Menlo", "Consolas", "monospace"],
  adjustFontFallback: false,
});

// Defaults every page inherits. Each public page sets its own title,
// description and canonical URL (see pageMetadata in ./lib/seo), and the
// private ones opt out of indexing (privateMetadata).
export const metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: `${SITE_NAME} | ${SITE_TAGLINE}`,
    template: `%s | ${SITE_NAME}`,
  },
  description: SITE_DESCRIPTION,
  applicationName: SITE_NAME,
  category: "finance",
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-snippet": -1,
      "max-image-preview": "large",
      "max-video-preview": -1,
    },
  },
  openGraph: {
    type: "website",
    siteName: SITE_NAME,
    locale: "en_US",
    title: `${SITE_NAME} | ${SITE_TAGLINE}`,
    description: SITE_DESCRIPTION,
    images: [SHARE_IMAGE],
  },
  twitter: {
    card: "summary_large_image",
    title: `${SITE_NAME} | ${SITE_TAGLINE}`,
    description: SITE_DESCRIPTION,
    images: [{ url: SHARE_IMAGE.url, alt: SHARE_IMAGE.alt }],
  },
  formatDetection: { telephone: false, address: false, email: false },
  ...(process.env.GOOGLE_SITE_VERIFICATION || process.env.BING_SITE_VERIFICATION
    ? {
        verification: {
          ...(process.env.GOOGLE_SITE_VERIFICATION
            ? { google: process.env.GOOGLE_SITE_VERIFICATION }
            : {}),
          ...(process.env.BING_SITE_VERIFICATION
            ? { other: { "msvalidate.01": process.env.BING_SITE_VERIFICATION } }
            : {}),
        },
      }
    : {}),
};

export const viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#E1261C",
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body
        className={`${fraunces.variable} ${inter.variable} ${jetbrainsMono.variable}`}
      >
        <SiteHeader/>
        {children}
        <Footer/>
        <CookieConsent/>
        <NavigationLoader />
      </body>
    </html>
  );
}