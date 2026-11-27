import frontendPackage from "../../package.json" with { type: "json" };

import brand from "../../public/brand.json" with { type: "json" };

export const KYUUBIKI_PRODUCT_CODENAME = brand.releaseCodename;
export const KYUUBIKI_PRODUCT_VERSION = process.env.NEXT_PUBLIC_KYUUBIKI_LAB_VERSION ?? frontendPackage.version;
export const KYUUBIKI_PRODUCT_VERSION_LABEL = `${KYUUBIKI_PRODUCT_CODENAME} ${KYUUBIKI_PRODUCT_VERSION}`;
// A dev-server badge is not a language-pack target or a persisted workflow version.
export const KYUUBIKI_DISPLAY_VERSION_LABEL = process.env.NODE_ENV === "development" && process.env.NEXT_PUBLIC_KYUUBIKI_DEV_DISPLAY_VERSION
  ? `${KYUUBIKI_PRODUCT_CODENAME} ${process.env.NEXT_PUBLIC_KYUUBIKI_DEV_DISPLAY_VERSION}`
  : KYUUBIKI_PRODUCT_VERSION_LABEL;
