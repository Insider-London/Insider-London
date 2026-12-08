import { verifyEnquiry } from "../enquiry-core.mjs";

export default function enquiryCheck(request, context) {
  // Test credentials are deliberately enabled only on this project's named review deployment.
  const review = context?.site?.id === "3ad90a98-b673-489b-b09d-f20c8892ddd0" &&
    new URL(request.url).hostname === "enquiry-form--insider-london-review.netlify.app";
  const env = {
    ENQUIRY_TEST_MODE: review ? "1" : "",
    ENQUIRY_HOSTNAME: process.env.ENQUIRY_HOSTNAME,
    TURNSTILE_SITE_KEY: process.env.TURNSTILE_SITE_KEY,
    TURNSTILE_SECRET_KEY: process.env.TURNSTILE_SECRET_KEY
  };
  return verifyEnquiry(request, env);
}

export const config = {
  path: "/api/enquiry-check",
  rateLimit: { windowLimit: 16, windowSize: 60, aggregateBy: ["ip", "domain"] }
};
