import { verifyEnquiry } from "../enquiry-core.mjs";

export default function enquiryCheck(request, context) {
  return verifyEnquiry(request, context?.site?.id);
}

export const config = {
  path: "/api/enquiry-check",
  rateLimit: { windowLimit: 16, windowSize: 60, aggregateBy: ["ip", "domain"] }
};
