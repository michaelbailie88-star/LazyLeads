// Extra categories, synonyms and group words. Kept separate from categories.js so the search "brain" is easy to grow.
// Tag shorthand: "shop=bakery|shop=pastry" -> [["shop","bakery"],["shop","pastry"]]
const T = (s) => (s ? s.split("|").map((p) => p.split("=")) : []);
const C = (id, label, group, tags, names, tier, aka, peaks = [], peakNote = "") => ({ id, label, group, tags: T(tags), names, tier, peaks, peakNote, aka });

export const EXTRA = [
  // Food
  C("bakery", "Bakeries & pastry shops", "Food", "shop=bakery|shop=pastry", "bakery|bake shop|patisserie|pastr(y|ies)", 2, ["bakery", "bakeries", "baked goods", "bread", "pastry", "cakes", "cake shop", "donuts", "doughnuts", "patisserie", "bagels"]),
  C("grocery", "Grocery & convenience stores", "Food", "shop=supermarket|shop=convenience|shop=greengrocer|shop=grocery", "grocer|\\bmarket\\b|variety|corner store", 2, ["grocery", "grocer", "supermarket", "convenience store", "corner store", "variety store", "fruit and vegetable", "produce", "ethnic grocery", "market"]),
  C("butcher", "Butchers, delis & specialty food", "Food", "shop=butcher|shop=deli|shop=seafood|shop=cheese|shop=chocolate|shop=confectionery|shop=spices|shop=tea|shop=coffee", "butcher|\\bdeli\\b|charcuterie|fish market|chocolat", 2, ["butcher", "deli", "delicatessen", "meat shop", "seafood", "fish market", "cheese shop", "chocolatier", "candy", "specialty food", "spice shop", "gourmet"]),
  C("bar", "Bars, pubs & breweries", "Food", "amenity=pub|amenity=bar|craft=brewery|craft=distillery|craft=winery|amenity=biergarten", "brew(ery|ing)|distillery|winery|taphouse|\\bpub\\b|tavern", 3, ["bar", "pub", "brewery", "craft beer", "winery", "distillery", "tavern", "taproom", "nightclub", "lounge"]),
  C("dessert", "Ice cream & dessert shops", "Food", "amenity=ice_cream|shop=ice_cream", "ice cream|gelato|frozen yogurt|dessert|creamery", 2, ["ice cream", "gelato", "frozen yogurt", "dessert", "creamery", "sweets"], [[5, 9]], "May-Sep"),
  // Retail
  C("clothing", "Clothing, shoes & jewellery", "Retail", "shop=clothes|shop=boutique|shop=shoes|shop=jewelry|shop=fashion_accessories|shop=bag|shop=tailor", "boutique|clothing|apparel|jewel(ry|ler)|tailor|alterations", 3, ["clothing", "clothes", "boutique", "fashion", "apparel", "shoes", "jewellery", "jewelry", "jeweller", "tailor", "alterations", "accessories", "dress shop"]),
  C("gifts", "Gifts, books & hobby shops", "Retail", "shop=gift|shop=books|shop=stationery|shop=toys|shop=games|shop=hobby|shop=craft|shop=art|shop=music|shop=musical_instrument|shop=party|shop=variety_store", "gift|bookstore|\\bbooks\\b|\\btoys?\\b|hobby|craft store|art supply|music store|party supply", 3, ["gift shop", "gifts", "books", "bookstore", "book shop", "toys", "toy store", "hobby", "craft store", "art supplies", "music store", "party supplies", "stationery", "games", "comics"]),
  C("furniture", "Furniture & home decor", "Retail", "shop=furniture|shop=interior_decoration|shop=antiques|shop=bed|shop=carpet|shop=curtain|shop=kitchen|shop=lighting|shop=houseware|shop=bathroom_furnishing", "furniture|home decor|\\binteriors?\\b|antique|mattress|kitchen showroom|lighting", 4, ["furniture", "home decor", "decor", "interior design", "interiors", "antiques", "mattress", "bedding", "kitchen showroom", "lighting", "home furnishings", "housewares"]),
  C("hardware", "Hardware, garden centres & building supply", "Retail", "shop=hardware|shop=doityourself|shop=garden_centre|shop=trade|shop=paint|shop=building_materials|shop=electrical|shop=tools", "hardware|garden cent(re|er)|nursery\\b|lumber|building suppl|home centre", 3, ["hardware", "hardware store", "building supply", "lumber", "garden centre", "garden center", "nursery", "plants", "paint store", "tool store", "home improvement"]),
  C("electronics", "Electronics & computer stores", "Retail", "shop=electronics|shop=computer|shop=mobile_phone|shop=hifi|shop=video_games|shop=camera|craft=electronics_repair", "electronics|\\bcomputers?\\b|\\bcell(ular)?\\b|phone (repair|shop)|\\bit (services|solutions)|video games?", 3, ["electronics", "computer store", "computers", "phone repair", "cell phone", "mobile phone", "video games", "camera shop", "audio", "hifi", "it services", "tech support", "computer repair", "it support"]),
  C("sporting", "Sports, bikes & outdoor stores", "Retail", "shop=sports|shop=bicycle|shop=outdoor|shop=fishing|shop=golf|shop=ski|shop=scuba_diving|shop=hunting", "bike shop|bicycle|sporting goods|outfitter|golf|\\bski\\b|fishing", 3, ["sporting goods", "sports store", "bike shop", "bicycle", "outdoor store", "outfitter", "fishing", "golf shop", "ski shop", "hunting"], [[3, 9]], "spring-fall"),
  C("thrift", "Thrift, consignment & pawn", "Retail", "shop=second_hand|shop=charity|shop=pawnbroker|shop=antiques", "thrift|consign|second hand|pawn|resale|vintage", 2, ["thrift", "thrift store", "consignment", "second hand", "used goods", "resale", "vintage", "pawn shop", "charity shop"]),
  C("artisan", "Artisans, makers & tailors", "Retail", "craft=tailor|craft=shoemaker|craft=jeweller|craft=sculptor|craft=pottery|craft=glaziery|craft=goldsmith|craft=upholsterer|craft=handicraft|craft=stonemason|craft=sewing|craft=leather|craft=basket_maker", "upholster|pottery|stained glass|leather|handmade|artisan|\\bstudio\\b", 3, ["artisan", "maker", "handmade", "handicraft", "pottery", "upholstery", "upholsterer", "stained glass", "leatherwork", "sewing", "seamstress", "crafts"]),
  C("farm", "Farms, farm markets & orchards", "Retail", "shop=farm|amenity=marketplace|shop=greengrocer", "farm market|farm stand|orchard|u-pick|pick your own|apiary|honey|maple|greenhouse", 3, ["farm", "farm market", "farmers market", "orchard", "u-pick", "honey", "maple syrup", "greenhouse", "produce stand", "agriculture"], [[5, 10]], "May-Oct"),
  // Health & wellness
  C("pharmacy", "Pharmacies", "Health", "amenity=pharmacy|healthcare=pharmacy", "pharmac|drug mart|apothecary", 3, ["pharmacy", "drug store", "drugstore", "pharmacist", "apothecary"]),
  C("optical", "Optometrists & opticians", "Health", "shop=optician|healthcare=optometrist", "optical|optometr|eye care|eyewear|vision", 4, ["optometrist", "optician", "eye doctor", "eyeglasses", "glasses", "eye care", "optical", "vision"]),
  C("clinic", "Doctors & medical clinics", "Health", "amenity=doctors|amenity=clinic|healthcare=doctor|healthcare=clinic", "medical clinic|family (doctor|practice)|walk-in|health centre", 4, ["doctor", "doctors", "clinic", "medical clinic", "family doctor", "walk in clinic", "physician", "medical"]),
  C("therapy", "Counsellors, therapists & wellness practitioners", "Health", "healthcare=psychotherapist|healthcare=counselling|healthcare=alternative|healthcare=naturopath|healthcare=acupuncture|office=therapist|shop=herbalist", "counsel+ing|therap(y|ist)|naturopath|acupunctur|holistic|reiki|psycholog", 4, ["counsellor", "counselor", "therapist", "therapy", "psychologist", "naturopath", "acupuncture", "holistic", "reiki", "wellness practitioner", "mental health", "alternative medicine", "life coach", "coach"]),
  C("medsupply", "Hearing, mobility & medical supply", "Health", "shop=hearing_aids|shop=medical_supply|healthcare=audiologist", "hearing|mobility|medical suppl|orthotic|prosthe", 4, ["hearing aids", "audiology", "medical supply", "mobility", "orthotics", "home health"]),
  C("yoga", "Yoga, pilates & mind-body studios", "Beauty & wellness", "", "yoga|pilates|barre|meditation|tai chi|wellness (studio|centre)|float", 3, ["yoga", "pilates", "barre", "meditation", "tai chi", "mindfulness", "wellness studio", "float spa"]),
  C("tattoo", "Tattoo & piercing studios", "Beauty & wellness", "shop=tattoo", "tattoo|piercing", 3, ["tattoo", "tattoos", "piercing", "body art", "ink"]),
  // Education & kids
  C("school", "Tutors, schools & training", "Education & kids", "amenity=language_school|amenity=prep_school|amenity=college|office=educational_institution|amenity=training", "tutor|academy|learning cent|education cent|school of|training|language school|kumon|mathnasium", 3, ["tutor", "tutoring", "school", "academy", "learning centre", "language school", "training", "education", "private school", "college", "courses"]),
  C("driving", "Driving schools", "Education & kids", "amenity=driving_school", "driving school|driver training|driving academy", 3, ["driving school", "driving lessons", "driver training", "learn to drive"]),
  C("lessons", "Music, dance & martial arts lessons", "Education & kids", "amenity=music_school|amenity=dancing_school|leisure=dance|leisure=martial_arts|sport=martial_arts", "music (school|lessons)|dance|martial arts|karate|taekwondo|judo|jiu.?jitsu|gymnastics|swim school|piano|guitar", 3, ["music lessons", "music school", "dance", "dance studio", "martial arts", "karate", "taekwondo", "judo", "gymnastics", "swimming lessons", "piano lessons", "guitar lessons", "lessons", "dojo"]),
  C("kidsfun", "Kids' activities & play centres", "Education & kids", "leisure=playground|leisure=trampoline_park|leisure=indoor_play|amenity=childcare", "play (cent|place)|kids|children's|trampoline|birthday part", 3, ["kids activities", "play centre", "indoor playground", "birthday parties", "children's activities", "trampoline park", "camp", "summer camp"]),
  // Pets
  C("petstore", "Pet stores & supplies", "Pets & animals", "shop=pet|shop=pet_supplies", "pet (store|supplies|food)|aquarium|pet\\b.*(mart|co\\b)", 3, ["pet store", "pet shop", "pet supplies", "pet food", "aquarium", "fish store"]),
  C("petservices", "Dog training, boarding & pet services", "Pets & animals", "amenity=animal_boarding|amenity=animal_training|shop=pet_grooming|amenity=animal_shelter", "dog (train|walk|daycare|board)|kennel|pet sit|doggie|canine|grooming", 3, ["dog training", "dog walker", "dog walking", "dog daycare", "kennel", "pet sitter", "pet boarding", "dog grooming", "groomer", "pet services"]),
  // Professional
  C("consulting", "Consultants, marketing & agencies", "Professional", "office=consulting|office=advertising_agency|office=marketing|office=company|office=it", "consult|marketing|agency|design studio|web design|branding|advertis|communications", 4, ["consultant", "consulting", "marketing", "marketing agency", "advertising", "web design", "branding", "agency", "digital agency", "seo", "pr firm", "communications"]),
  C("architect", "Architects, engineers & surveyors", "Professional", "office=architect|office=engineer|office=surveyor|craft=surveyor", "architect|engineering|surveyor|drafting|design build", 5, ["architect", "engineer", "engineering", "surveyor", "land surveyor", "drafting", "designer", "structural"]),
  C("printing", "Printing, signs & copy shops", "Professional", "shop=copyshop|craft=printer|craft=signmaker|shop=printing", "print(ing|ers?)|\\bsigns?\\b|signage|copy|graphics|screen print|embroider", 3, ["printing", "printer", "print shop", "copy shop", "signs", "sign shop", "signage", "graphics", "embroidery", "screen printing", "promotional products", "t-shirts"]),
  C("locksmith", "Locksmiths & security", "Professional", "shop=locksmith|craft=locksmith", "\\block(smith)?s?\\b|security|alarm|surveillance|camera systems", 4, ["locksmith", "locks", "security", "alarm", "alarm systems", "surveillance", "cctv", "safe"]),
  C("storage", "Storage, courier & logistics", "Professional", "shop=storage_rental|office=courier|office=logistics|amenity=post_office", "storage|self.?storage|courier|delivery|logistics|freight|trucking|shipping", 3, ["storage", "self storage", "courier", "delivery", "logistics", "freight", "trucking", "shipping", "warehouse"]),
  C("travel", "Travel agents & tour operators", "Events & travel", "shop=travel_agency|office=travel_agent|office=tour_operator|tourism=information", "travel|\\btours?\\b|cruise|vacation", 3, ["travel agent", "travel agency", "tours", "tour operator", "cruise", "vacation", "travel"]),
  C("employment", "Staffing & employment services", "Professional", "office=employment_agent|office=recruitment", "staffing|recruit|employment|talent|temp agency", 4, ["staffing", "recruiter", "recruitment", "employment agency", "temp agency", "hr", "human resources"]),
  C("immigration", "Immigration & settlement services", "Professional", "office=immigration", "immigration|visa|settlement|citizenship", 4, ["immigration", "immigration consultant", "visa", "settlement services", "citizenship"]),
  C("propmgmt", "Property management", "Professional", "office=property_management|office=estate_agent", "property manag|\\brentals?\\b|landlord|strata|condo manag", 4, ["property management", "property manager", "rentals", "landlord", "condo management", "strata"]),
  C("funeral", "Funeral homes", "Professional", "shop=funeral_directors|amenity=funeral_hall|office=funeral_director", "funeral|cremation|memorial", 4, ["funeral home", "funeral", "cremation", "memorial"]),
  // Events & travel
  C("hotel", "Hotels, B&Bs & inns", "Events & travel", "tourism=hotel|tourism=motel|tourism=guest_house|tourism=hostel|tourism=chalet|tourism=apartment", "\\binn\\b|b&b|bed and breakfast|lodge|resort|suites|motel|cottage", 4, ["hotel", "motel", "inn", "b&b", "bed and breakfast", "lodging", "accommodation", "resort", "airbnb host", "guest house", "cottage rental"], [[5, 9]], "summer"),
  C("venue", "Event venues & wedding services", "Events & travel", "amenity=events_venue|amenity=community_centre|amenity=social_centre|shop=wedding", "wedding|banquet|event (venue|cent|plan|rental)|venue|party (rental|hall)|\\bdj\\b|bridal", 4, ["event venue", "wedding venue", "wedding", "banquet hall", "event planner", "party rentals", "bridal", "dj", "reception hall", "event rentals"], [[4, 10]], "wedding season Apr-Oct"),
  C("recreation", "Entertainment & recreation", "Events & travel", "leisure=bowling_alley|leisure=amusement_arcade|leisure=escape_game|leisure=miniature_golf|leisure=trampoline_park|leisure=golf_course|leisure=water_park|tourism=attraction|tourism=museum|tourism=gallery", "escape room|bowling|arcade|mini golf|axe throw|laser tag|paintball|golf|go.?kart|\\bstudio\\b", 3, ["entertainment", "recreation", "bowling", "arcade", "escape room", "mini golf", "axe throwing", "laser tag", "attraction", "museum", "gallery", "golf course", "things to do"]),
  C("rental", "Equipment & tool rental", "Events & travel", "shop=rental|amenity=car_rental|amenity=bicycle_rental", "\\brentals?\\b|equipment hire|tool rental|bin rental", 3, ["rental", "rentals", "equipment rental", "tool rental", "car rental", "bike rental", "hire"]),
  // Automotive
  C("tires", "Tire shops & auto parts", "Automotive", "shop=tyres|shop=car_parts|shop=tires", "tire|tyre|auto parts|wheel|brake|muffler|transmission|oil change|lube", 4, ["tires", "tire shop", "tyres", "auto parts", "car parts", "brakes", "muffler", "transmission", "oil change", "wheels"], [[10, 12], [3, 4]], "tire swaps Oct-Dec, Mar-Apr"),
  C("cardealer", "Car dealers & used cars", "Automotive", "shop=car|shop=motorcycle|shop=caravan|shop=truck|shop=boat|shop=trailer", "motors|auto (sales|mall|group)|used cars|dealership|motorsports|\\brv\\b|marine|trailer", 5, ["car dealer", "dealership", "used cars", "auto sales", "motorcycle", "rv", "boat dealer", "marine", "trailers", "cars for sale", "powersports"]),
  // Trades & industrial
  C("welding", "Welding, fabrication & machine shops", "Trades & industrial", "craft=metal_construction|craft=blacksmith|craft=welder|craft=toolmaker|craft=machinist", "weld|fabricat|machine shop|metal works?|steel|iron works|ornamental iron|sheet metal", 4, ["welding", "welder", "fabrication", "metal fabrication", "machine shop", "blacksmith", "steel", "sheet metal", "metalwork", "ironwork"]),
  C("cabinetry", "Cabinetry, millwork & woodworking", "Trades & industrial", "craft=joiner|craft=carpenter|craft=cabinet_maker|craft=wood", "cabinet|millwork|woodwork|joinery|custom wood|furniture mak", 4, ["cabinet maker", "cabinetry", "cabinets", "millwork", "woodworking", "joinery", "custom furniture", "carpentry", "kitchen cabinets", "carpenter"]),
  C("handyman", "Handymen & home repair", "Home services", "craft=handyman|office=handyman", "handyman|home repair|odd jobs|fix.?it", 3, ["handyman", "home repair", "odd jobs", "fix it", "maintenance", "property maintenance"]),
  C("applianceRepair", "Appliance repair & installation", "Home services", "craft=appliance_repair|shop=appliance", "appliance|washer|dryer|fridge repair|stove|dishwasher", 4, ["appliance repair", "appliances", "washer dryer", "fridge repair", "stove repair", "dishwasher"]),
  C("excavation", "Excavation, septic & hauling", "Trades & industrial", "", "excavat|septic|bobcat|hauling|trenching|aggregate|gravel|demolition|dump truck|backhoe", 4, ["excavation", "septic", "bobcat", "hauling", "trenching", "gravel", "demolition", "land clearing", "grading"], [[4, 11]], "Apr-Nov"),
  C("solar", "Solar, insulation & energy upgrades", "Trades & industrial", "craft=solar|office=energy_supplier", "solar|insulation|spray foam|energy (audit|efficien)|geothermal|heat pump|weatherproof", 5, ["solar", "solar panels", "insulation", "spray foam", "energy efficiency", "geothermal", "energy audit", "heat pumps"]),
  C("junk", "Junk removal, bins & waste", "Home services", "amenity=recycling", "junk|bin rental|waste|disposal|dumpster|rubbish|recycl|scrap", 3, ["junk removal", "bin rental", "dumpster", "waste removal", "garbage", "recycling", "scrap metal", "disposal"]),
  C("waterproof", "Waterproofing, foundation & masonry", "Home services", "craft=stonemason|craft=bricklayer", "waterproof|foundation|masonry|brick|chimney|stucco|parging|basement", 5, ["waterproofing", "foundation repair", "masonry", "bricklayer", "chimney", "stucco", "basement", "stonework"], [[5, 10]], "May-Oct"),
  C("nonprofit", "Non-profits & associations", "Community", "office=ngo|office=association|office=foundation|amenity=social_facility|amenity=community_centre", "association|foundation|society|\\bclub\\b|\\bcentre\\b|charity|non.?profit|food bank|legion", 2, ["non profit", "nonprofit", "charity", "association", "club", "society", "foundation", "community group", "ngo"]),
];

// Words that mean "all kinds of local business".
export const BROAD_WORDS = ["small business", "small businesses", "local business", "local businesses", "business", "businesses", "any", "anything", "everything", "all", "all businesses", "any business", "local", "mom and pop", "independent", "independent business", "companies", "company", "small companies", "sme", "smb", "shops and services", "services", "storefront", "startups"];

// Extra words that stand for a whole group of categories.
export const GROUP_AKA = {
  "Home services": ["home services", "home", "trades", "tradespeople", "contractors", "house", "property services", "home improvement", "residential"],
  "Automotive": ["automotive", "auto", "cars", "vehicles", "car"],
  "Beauty & wellness": ["beauty", "wellness", "personal care", "salons", "health and beauty", "beauty and wellness", "spa"],
  "Health": ["health", "healthcare", "health care", "medical", "clinics"],
  "Food": ["food", "food and drink", "dining", "eating", "hospitality", "food businesses", "restaurants and food", "food and beverage"],
  "Professional": ["professional", "professional services", "office", "business services", "corporate", "b2b", "offices"],
  "Creative": ["creative", "creatives", "media", "creative services"],
  "Retail": ["retail", "shops", "stores", "shopping", "boutiques", "storefronts", "retailers", "shop"],
  "Community": ["community", "community organizations", "civic"],
  "Education & kids": ["education", "kids", "children", "schools", "lessons", "training", "learning", "youth", "family"],
  "Pets & animals": ["pets", "animals", "pet", "pet services"],
  "Events & travel": ["events", "travel", "tourism", "entertainment", "leisure", "hospitality and travel", "fun"],
  "Trades & industrial": ["industrial", "manufacturing", "fabrication", "heavy trades", "construction trades"],
};

// Synonyms for the original 35 categories (defined in categories.js).
export const AKA = {
  hvac: ["heating", "furnace", "air conditioning", "ac repair", "cooling", "refrigeration", "heat pump", "hvac"],
  plumber: ["plumbing", "drains", "pipes", "plumbers", "plumber", "leak repair", "drain cleaning"],
  electrician: ["electrical", "electric", "wiring", "electricians", "electrician", "panel upgrade"],
  roofing: ["roofer", "roofers", "roof repair", "shingles", "eavestrough", "roofing", "roof", "gutters"],
  contractor: ["contractors", "renovation", "renovations", "builder", "builders", "construction", "remodel", "remodeling", "general contractor", "home builder", "basement finishing", "additions"],
  painter: ["painters", "painting", "paint", "house painter", "interior painting", "exterior painting"],
  landscaping: ["landscaper", "landscapers", "lawn care", "lawn", "garden", "gardening", "tree service", "tree removal", "yard", "grass cutting", "lawn mowing", "lawn maintenance", "arborist"],
  snow: ["snow plow", "snow plowing", "snow clearing", "snow removal", "winter maintenance", "plowing", "ploughing"],
  cleaning: ["cleaners", "maid", "maids", "janitorial", "house cleaning", "commercial cleaning", "cleaning", "laundry", "dry cleaning", "window cleaning", "carpet cleaning", "pressure washing"],
  pest: ["exterminator", "pest", "bugs", "rodent", "termite", "pest control", "wildlife removal"],
  flooring: ["floors", "hardwood", "tile", "carpet installation", "flooring", "laminate", "vinyl plank"],
  concrete: ["paving", "asphalt", "driveway", "driveways", "fence", "fencing", "concrete", "interlock", "decks", "patio"],
  movers: ["moving", "moving company", "relocation", "removals", "movers", "mover"],
  windows: ["windows", "doors", "garage door", "garage doors", "overhead door", "window installation", "door installation"],
  auto: ["mechanic", "car repair", "auto repair", "garage", "automotive repair", "car mechanic", "auto service", "auto shop", "mechanics"],
  bodyshop: ["collision", "auto body", "body shop", "dent repair", "collision repair", "paintless dent"],
  towing: ["tow truck", "towing", "roadside", "roadside assistance", "tow"],
  detailing: ["car wash", "detailing", "auto detailing", "car detailing", "carwash"],
  hair: ["hairdresser", "barber", "barbershop", "barber shop", "salon", "hair salon", "haircut", "stylist", "hair stylist", "hairstylist"],
  beauty: ["nails", "nail salon", "spa", "esthetician", "aesthetics", "lashes", "waxing", "skin care", "medspa", "med spa", "makeup", "facials", "beauty salon", "brows"],
  gym: ["fitness", "gym", "gyms", "crossfit", "personal trainer", "workout", "fitness studio", "boot camp", "training studio"],
  massage: ["massage", "massage therapy", "physio", "physiotherapy", "physiotherapist", "chiropractor", "chiro", "rmt", "osteopath", "chiropractic", "sports therapy"],
  dentist: ["dental", "dentists", "dentist", "orthodontist", "orthodontics", "dental clinic", "denture"],
  vet: ["veterinarian", "vet clinic", "animal hospital", "pet care", "vet", "vets", "veterinary", "animal clinic"],
  childcare: ["daycare", "day care", "preschool", "child care", "childcare", "kindergarten", "nursery school", "home daycare"],
  restaurant: ["restaurants", "restaurant", "eatery", "takeout", "diner", "pizza", "pizzeria", "sushi", "bistro", "fast food", "burgers", "burger", "cafe restaurant", "grill", "steakhouse", "thai", "indian food", "chinese food", "food service"],
  cafe: ["coffee", "coffee shop", "cafe", "café", "cafes", "tea house", "espresso", "roaster", "coffee roaster"],
  catering: ["caterer", "caterers", "food truck", "food trucks", "event catering", "catering", "meal prep"],
  accountant: ["accounting", "bookkeeper", "bookkeeping", "tax", "cpa", "tax preparation", "accountant", "accountants", "payroll", "tax return"],
  lawyer: ["law firm", "legal", "attorney", "paralegal", "notary", "lawyer", "lawyers", "solicitor", "barrister", "law office"],
  realestate: ["real estate", "realtor", "realtors", "realty", "homes for sale", "real estate agent", "real estate broker", "brokerage"],
  insurance: ["broker", "insurance broker", "mortgage", "mortgage broker", "financial advisor", "wealth", "insurance", "financial planner", "financial planning", "investment advisor"],
  photo: ["photographer", "photographers", "photography", "videographer", "video", "wedding photographer", "photo studio", "portrait", "headshots"],
  florist: ["flowers", "flower shop", "floral", "florist", "bouquets", "floral design"],
  church: ["church", "churches", "faith", "temple", "mosque", "place of worship", "ministry", "synagogue", "parish"],
};
