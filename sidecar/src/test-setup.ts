import { readFirefoxDirectForTest } from "./guest-cookies";
import { setBrowserAccessForTest } from "./browser-access";

readFirefoxDirectForTest(false);
// suites that fake a browser read are allowed it; browser-access.test.ts checks the gate
setBrowserAccessForTest(() => true);
