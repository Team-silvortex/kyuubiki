import frontendPackage from "../../package.json" with { type: "json" };

import brand from "../../public/brand.json" with { type: "json" };
import { productDisplayVersion } from "../../../desktop-shared/src/platform.ts";

export const KYUUBIKI_PRODUCT_CODENAME = brand.releaseCodename;
export const KYUUBIKI_PRODUCT_VERSION = process.env.NEXT_PUBLIC_KYUUBIKI_LAB_VERSION ?? frontendPackage.version;
export const KYUUBIKI_PRODUCT_VERSION_LABEL = `${KYUUBIKI_PRODUCT_CODENAME} ${KYUUBIKI_PRODUCT_VERSION}`;
// A dev-server badge is not a language-pack target or a persisted workflow version.
const displayBase = process.env.NODE_ENV === "development" && process.env.NEXT_PUBLIC_KYUUBIKI_DEV_DISPLAY_VERSION
  ? process.env.NEXT_PUBLIC_KYUUBIKI_DEV_DISPLAY_VERSION
  : KYUUBIKI_PRODUCT_VERSION;
export const KYUUBIKI_DISPLAY_VERSION_LABEL = process.env.NEXT_PUBLIC_KYUUBIKI_LAB_VERSION
  ? KYUUBIKI_PRODUCT_VERSION_LABEL
  : `${KYUUBIKI_PRODUCT_CODENAME} ${productDisplayVersion(brand, displayBase)}`;
