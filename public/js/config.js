// Edit this file to change who the emails come from and which links they carry.
// CASL (Canada's anti-spam law) requires every commercial email to identify the sender and include a
// mailing address plus a working way to opt out. Fill in `address` before you send anything.
export const SENDER = {
  name: "Michael Bailie",
  business: "The Lazy Creator Company",
  email: "thelazycreatorco@gmail.com",
  site: "https://thelazycreatorcompany.com",
  address: "83 Conroy Crescent, Guelph, ON", // business mailing address (CASL requires it in every email)
  phone: "",   // optional
};

// His own site is always first.
export const LIVE_SITES = [
  { name: "The Lazy Creator Company", url: "https://thelazycreatorcompany.com", blurb: "My studio site: websites, games and apps built start to finish." },
  { name: "HindSited", url: "https://hindsited.com", blurb: "A free website check that scans a site and shows what to fix." },
  { name: "LazyLeads", url: "https://lazyleads.net", blurb: "My lead finder: it finds local businesses, checks their websites and writes the email." },
  { name: "OmniFlow AI", url: "https://omniflowai.org", blurb: "My app that turns one idea into posts, short videos and ad kits." },
  { name: "Staged Right Carpentry", url: "https://thelazycreatorcompany.com/builds/staged-right-carpentry/", blurb: "Custom carpentry and cabinet-making, Nova Scotia." },
  { name: "Creative Acoustics Ltd.", url: "https://creativeacousticsltd.netlify.app/", blurb: "A luthier's showcase site with real photography." },
  { name: "Wolfe Healings", url: "https://wolfehealings.netlify.app/", blurb: "A booking-focused site for a healing practice." },
  { name: "Double Treble Stitches", url: "https://doubletreblestitches.com/", blurb: "A handmade-goods shop." },
  { name: "Mixed by Freddy", url: "https://mixedbyfreddy.netlify.app/", blurb: "A mixing and mastering site with playable mixes and a quote form." },
];
export const CASE_STUDIES = [
  { name: "Staged Right Carpentry", url: "https://thelazycreatorcompany.com/work/staged-right-carpentry.html" },
  { name: "Creative Acoustics", url: "https://thelazycreatorcompany.com/work/creative-acoustics.html" },
  { name: "Wolfe Healings", url: "https://thelazycreatorcompany.com/work/wolfe-healings.html" },
  { name: "Double Treble Stitches", url: "https://thelazycreatorcompany.com/work/double-treble-stitches.html" },
  { name: "Mixed by Freddy", url: "https://thelazycreatorcompany.com/work/mixed-by-freddy" },
  { name: "HindSited", url: "https://thelazycreatorcompany.com/work/hindsited.html" },
  { name: "OmniFlow AI", url: "https://thelazycreatorcompany.com/work/omniflow-ai.html" },
  { name: "This site (TLCC)", url: "https://thelazycreatorcompany.com/work/tlcc-site-build.html" },
  { name: "All case studies", url: "https://thelazycreatorcompany.com/work.html" },
];

export const HINDSITED = "https://hindsited.com";
