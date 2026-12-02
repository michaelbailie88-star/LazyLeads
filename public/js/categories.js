// Business categories: how to find them in OpenStreetMap, how valuable a website client in that
// trade tends to be (tier 1-5), and when their busy seasons are (month ranges, circular).
// tags: OSM key/value pairs.  names: optional name regex (for trades OSM has no clean tag for).
const BASE = [
  { id: "hvac", label: "HVAC / heating & cooling", group: "Home services", tags: [["craft", "hvac"], ["shop", "hvac"]], names: "hvac|heating|furnace|air condition|a\\/c|refrigeration", tier: 5, peaks: [[10, 1], [6, 8]], peakNote: "heating Oct-Jan, cooling Jun-Aug" },
  { id: "plumber", label: "Plumbers", group: "Home services", tags: [["craft", "plumber"], ["shop", "plumber"]], names: "plumb|drain|rooter", tier: 5, peaks: [], peakNote: "" },
  { id: "electrician", label: "Electricians", group: "Home services", tags: [["craft", "electrician"]], names: "electric(al|ian)", tier: 5, peaks: [], peakNote: "" },
  { id: "roofing", label: "Roofing", group: "Home services", tags: [["craft", "roofer"]], names: "roof", tier: 5, peaks: [[5, 10]], peakNote: "roofing season May-Oct" },
  { id: "contractor", label: "General contractors & renovation", group: "Home services", tags: [["craft", "builder"], ["craft", "carpenter"], ["office", "construction_company"], ["office", "contractor"]], names: "contracting|renovat|construction|builders?\\b|remodel", tier: 5, peaks: [[4, 10]], peakNote: "build season Apr-Oct" },
  { id: "painter", label: "Painters", group: "Home services", tags: [["craft", "painter"]], names: "paint(ing|ers?)\\b", tier: 4, peaks: [[5, 9]], peakNote: "May-Sep" },
  { id: "landscaping", label: "Landscaping & lawn care", group: "Home services", tags: [["craft", "gardener"], ["office", "landscaping"]], names: "landscap|lawn|garden(ing|er)|tree (service|care)|arbor", tier: 4, peaks: [[4, 10]], peakNote: "Apr-Oct" },
  { id: "snow", label: "Snow removal", group: "Home services", tags: [], names: "snow (removal|plow|clearing)|plowing|ploughing|snow ?busters?|snow\\b.*(service|ltd|inc)", tier: 3, peaks: [[11, 3]], peakNote: "Nov-Mar" },
  { id: "cleaning", label: "Cleaning services", group: "Home services", tags: [["office", "cleaning"], ["shop", "laundry"]], names: "clean(ing|ers)|janitor|maid", tier: 3, peaks: [[3, 5]], peakNote: "spring clean Mar-May" },
  { id: "pest", label: "Pest control", group: "Home services", tags: [["craft", "pest_control"]], names: "pest|exterminat", tier: 4, peaks: [[5, 9]], peakNote: "May-Sep" },
  { id: "flooring", label: "Flooring", group: "Home services", tags: [["shop", "flooring"], ["craft", "floorer"]], names: "flooring|hardwood|tile", tier: 4, peaks: [], peakNote: "" },
  { id: "concrete", label: "Concrete, paving & fencing", group: "Home services", tags: [["craft", "concrete"], ["craft", "paver"], ["craft", "fence"]], names: "concrete|paving|asphalt|fenc(e|ing)|decks?\\b|interlock", tier: 4, peaks: [[5, 9]], peakNote: "May-Sep" },
  { id: "movers", label: "Movers", group: "Home services", tags: [["shop", "moving"], ["office", "moving_company"]], names: "mov(ing|ers)\\b", tier: 3, peaks: [[5, 9]], peakNote: "May-Sep" },
  { id: "windows", label: "Windows, doors & garage doors", group: "Home services", tags: [["craft", "window_construction"], ["shop", "doors"]], names: "windows?\\b|garage door|doors?\\b", tier: 4, peaks: [], peakNote: "" },

  { id: "auto", label: "Auto repair", group: "Automotive", tags: [["shop", "car_repair"]], names: null, tier: 4, peaks: [[10, 12], [4, 5]], peakNote: "tire seasons" },
  { id: "bodyshop", label: "Auto body & collision", group: "Automotive", tags: [], names: "collision|auto ?body|body ?shop", tier: 4, peaks: [[11, 2]], peakNote: "winter collisions" },
  { id: "towing", label: "Towing", group: "Automotive", tags: [], names: "tow(ing)?\\b", tier: 3, peaks: [[12, 2]], peakNote: "winter" },
  { id: "detailing", label: "Car wash & detailing", group: "Automotive", tags: [["amenity", "car_wash"]], names: "detail", tier: 2, peaks: [[4, 6]], peakNote: "spring" },

  { id: "hair", label: "Hair salons & barbers", group: "Beauty & wellness", tags: [["shop", "hairdresser"]], names: null, tier: 3, peaks: [[11, 12]], peakNote: "holidays" },
  { id: "beauty", label: "Beauty, nails & spas", group: "Beauty & wellness", tags: [["shop", "beauty"], ["leisure", "spa"]], names: "nails?|spa\\b|esthetic|lash|wax", tier: 3, peaks: [[11, 12]], peakNote: "holidays" },
  { id: "gym", label: "Gyms & fitness studios", group: "Beauty & wellness", tags: [["leisure", "fitness_centre"], ["leisure", "sports_centre"]], names: "yoga|pilates|crossfit|fitness", tier: 3, peaks: [[1, 2]], peakNote: "New Year surge" },
  { id: "massage", label: "Massage, physio & chiropractic", group: "Beauty & wellness", tags: [["healthcare", "physiotherapist"], ["healthcare", "chiropractor"], ["shop", "massage"]], names: "massage|physio|chiro", tier: 4, peaks: [], peakNote: "" },

  { id: "dentist", label: "Dentists", group: "Health", tags: [["amenity", "dentist"], ["healthcare", "dentist"]], names: null, tier: 5, peaks: [], peakNote: "" },
  { id: "vet", label: "Veterinarians & pet care", group: "Pets & animals", tags: [["amenity", "veterinary"], ["shop", "pet_grooming"]], names: "groom|kennel|dog train", tier: 4, peaks: [], peakNote: "" },
  { id: "childcare", label: "Daycares & childcare", group: "Health", tags: [["amenity", "childcare"], ["amenity", "kindergarten"]], names: null, tier: 3, peaks: [[8, 9]], peakNote: "fall enrolment" },

  { id: "restaurant", label: "Restaurants", group: "Food", tags: [["amenity", "restaurant"], ["amenity", "fast_food"]], names: null, tier: 3, peaks: [[11, 12]], peakNote: "holiday season" },
  { id: "cafe", label: "Cafes & coffee shops", group: "Food", tags: [["amenity", "cafe"]], names: null, tier: 2, peaks: [[11, 12]], peakNote: "holiday season" },
  { id: "catering", label: "Catering & food trucks", group: "Food", tags: [["craft", "caterer"], ["amenity", "food_court"]], names: "catering|food truck", tier: 3, peaks: [[5, 9]], peakNote: "wedding/event season" },

  { id: "accountant", label: "Accountants & bookkeepers", group: "Professional", tags: [["office", "accountant"], ["office", "tax_advisor"]], names: "account|bookkeep|tax", tier: 4, peaks: [[1, 4]], peakNote: "tax season Jan-Apr" },
  { id: "lawyer", label: "Lawyers & paralegals", group: "Professional", tags: [["office", "lawyer"]], names: "law\\b|paralegal|barrister", tier: 4, peaks: [], peakNote: "" },
  { id: "realestate", label: "Real estate", group: "Professional", tags: [["office", "estate_agent"]], names: "realt(y|or)|real estate", tier: 4, peaks: [[3, 6]], peakNote: "spring market" },
  { id: "insurance", label: "Insurance & mortgage brokers", group: "Professional", tags: [["office", "insurance"], ["office", "financial_advisor"]], names: "insurance|mortgage", tier: 4, peaks: [], peakNote: "" },
  { id: "photo", label: "Photographers & videographers", group: "Creative", tags: [["craft", "photographer"], ["shop", "photo"], ["craft", "photographic_laboratory"]], names: "photograph|videograph|studios?\\b", tier: 3, peaks: [[5, 10]], peakNote: "wedding season" },
  { id: "florist", label: "Florists", group: "Retail", tags: [["shop", "florist"]], names: null, tier: 2, peaks: [[2, 2], [5, 5], [12, 12]], peakNote: "Valentine's, Mother's Day, holidays" },
  { id: "church", label: "Churches & faith organizations", group: "Community", tags: [["amenity", "place_of_worship"]], names: null, tier: 2, peaks: [[11, 12], [3, 4]], peakNote: "Advent, Easter" },
];

import { EXTRA, AKA } from "./catalog.js";
BASE.forEach((c) => { c.aka = AKA[c.id] || []; });
export const CATEGORIES = [...BASE, ...EXTRA];
export const categoryById = (id) => CATEGORIES.find((c) => c.id === id) || null;
export const CATEGORY_GROUPS = [...new Set(CATEGORIES.map((c) => c.group))];

export const PROVINCES = [
  ["AB", "Alberta"], ["BC", "British Columbia"], ["MB", "Manitoba"], ["NB", "New Brunswick"], ["NL", "Newfoundland and Labrador"],
  ["NS", "Nova Scotia"], ["NT", "Northwest Territories"], ["NU", "Nunavut"], ["ON", "Ontario"], ["PE", "Prince Edward Island"],
  ["QC", "Quebec"], ["SK", "Saskatchewan"], ["YT", "Yukon"],
];
export const US_STATES = [
  ["AL", "Alabama"], ["AK", "Alaska"], ["AZ", "Arizona"], ["AR", "Arkansas"], ["CA", "California"], ["CO", "Colorado"], ["CT", "Connecticut"], ["DE", "Delaware"],
  ["DC", "District of Columbia"], ["FL", "Florida"], ["GA", "Georgia"], ["HI", "Hawaii"], ["ID", "Idaho"], ["IL", "Illinois"], ["IN", "Indiana"], ["IA", "Iowa"],
  ["KS", "Kansas"], ["KY", "Kentucky"], ["LA", "Louisiana"], ["ME", "Maine"], ["MD", "Maryland"], ["MA", "Massachusetts"], ["MI", "Michigan"], ["MN", "Minnesota"],
  ["MS", "Mississippi"], ["MO", "Missouri"], ["MT", "Montana"], ["NE", "Nebraska"], ["NV", "Nevada"], ["NH", "New Hampshire"], ["NJ", "New Jersey"], ["NM", "New Mexico"],
  ["NY", "New York"], ["NC", "North Carolina"], ["ND", "North Dakota"], ["OH", "Ohio"], ["OK", "Oklahoma"], ["OR", "Oregon"], ["PA", "Pennsylvania"], ["RI", "Rhode Island"],
  ["SC", "South Carolina"], ["SD", "South Dakota"], ["TN", "Tennessee"], ["TX", "Texas"], ["UT", "Utah"], ["VT", "Vermont"], ["VA", "Virginia"], ["WA", "Washington"],
  ["WV", "West Virginia"], ["WI", "Wisconsin"], ["WY", "Wyoming"],
];
// Countries LazyLeads searches. wide = the whole-country search area (OpenStreetMap relation; bbox is [south, north, west, east]).
export const COUNTRIES = {
  ca: { code: "ca", name: "Canada", regionWord: "province", regions: PROVINCES, anywhere: "Anywhere in Canada",
    wide: { label: "all of Canada", osmType: "relation", osmId: 1428125, area: 3601428125, lat: 56.1, lon: -106.3, bbox: [41.6, 83.2, -141.1, -52.6], province: "", country: "ca" } },
  us: { code: "us", name: "United States", regionWord: "state", regions: US_STATES, anywhere: "Anywhere in the United States",
    wide: { label: "all of the United States", osmType: "relation", osmId: 148838, area: 3600148838, lat: 39.8, lon: -98.6, bbox: [24.4, 49.4, -125.0, -66.9], province: "", country: "us" } },
};
export const countryOf = (c) => COUNTRIES[String(c || "").toLowerCase()] || COUNTRIES.ca;
export const regionName = (code, country = "ca") => (countryOf(country).regions.find((p) => p[0] === String(code || "").toUpperCase()) || [])[1] || "";
// "ON", "Ontario", "CA-ON" (Nominatim's ISO code) -> "ON"; works for US states too.
export function regionCode(nameOrCode, country = "ca") {
  const s = String(nameOrCode || "").trim().toLowerCase().replace(/^(ca|us)-/, "");
  if (!s) return "";
  if (String(country).toLowerCase() !== "us") return provinceCode(s);
  const hit = US_STATES.find((p) => p[0].toLowerCase() === s || p[1].toLowerCase() === s);
  return hit ? hit[0] : "";
}
export const provinceName = (code) => (PROVINCES.find((p) => p[0] === String(code || "").toUpperCase()) || [])[1] || "";
export function provinceCode(nameOrCode) {
  const s = String(nameOrCode || "").trim().toLowerCase();
  if (!s) return "";
  const hit = PROVINCES.find((p) => p[0].toLowerCase() === s || p[1].toLowerCase() === s || s.replace(/é/g, "e").startsWith(p[1].toLowerCase().replace(/é/g, "e")));
  if (hit) return hit[0];
  if (s === "québec") return "QC";
  return "";
}

// Franchise / national chains: a client hunter wants owner-operated local businesses, not these.
export const CHAINS = ["tim hortons", "mcdonald", "subway", "starbucks", "a&w", "harvey", "wendy", "burger king", "kfc", "pizza pizza", "pizza hut", "domino", "boston pizza", "swiss chalet", "popeyes", "dairy queen", "mary brown", "second cup", "country style", "pizza nova", "little caesars", "papa john", "five guys", "taco bell", "chipotle", "panera", "montana", "east side mario", "the keg", "milestones", "earls", "cactus club", "joeys", "moxie", "denny", "ihop", "mr sub", "quiznos", "freshii", "booster juice", "krispy kreme", "baskin", "cold stone", "tim horton",
  "canadian tire", "home depot", "lowe", "rona", "home hardware", "walmart", "costco", "shoppers drug", "rexall", "jean coutu", "pharmaprix", "london drugs", "sobeys", "loblaws", "no frills", "metro", "food basics", "freshco", "zehrs", "save-on-foods", "dollarama", "dollar tree", "giant tiger",
  "rbc", "royal bank", "td canada", "td bank", "bmo", "scotiabank", "cibc", "national bank", "desjardins", "h&r block", "service canada",
  "jiffy lube", "mr. lube", "mr lube", "midas", "mr. muffler", "speedy auto", "kal tire", "fountain tire", "active green", "ziebart", "meineke", "monro", "oil changers", "great canadian oil change", "lube city", "ntb", "napa auto", "canadian tire auto",
  "roto-rooter", "mr. rooter", "mr rooter", "mr. electric", "one hour heating", "service experts", "enercare", "reliance home", "sears home", "stanley steemer", "molly maid", "merry maids", "servicemaster", "chem-dry", "winmar", "paul davis", "belfor", "terminix", "orkin", "rentokil", "fantastic sams", "great clips", "supercuts", "sport clips", "chatters", "regis", "jenny craig", "weight watchers", "goodlife", "planet fitness", "anytime fitness", "snap fitness", "orangetheory", "f45", "curves", "mastermind toys", "re/max", "remax", "royal lepage", "century 21", "keller williams", "coldwell banker", "exp realty", "sutton group", "state farm", "allstate", "intact", "aviva", "td insurance", "belairdirect", "kumon", "sylvan", "oxford learning", "kids & company", "banfield", "petsmart", "petvalu", "pet valu", "global pet", "mark's", "staples", "best buy", "the brick", "leon's", "ikea", "winners", "marshalls", "homesense", "sally beauty", "ulta", "sephora", "lenscrafters", "pearle vision", "specsavers", "dentalcorp", "bell", "rogers", "telus", "fido", "koodo", "virgin plus", "freedom mobile", "the source", "fedex", "ups store", "canada post", "purolator", "enterprise rent", "budget rent", "avis", "hertz", "u-haul", "two men and a truck", "budget car", "esso", "petro-canada", "shell", "pioneer", "husky", "ultramar", "circle k", "7-eleven", "mac's", "couche-tard", "turkey hill", "uni-select"];
