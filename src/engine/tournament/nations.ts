import type { Archetype, Lean } from '../players/generate.ts';
import type { BallBrand } from '../physics/ball.ts';
import type { BowlerStyle } from '../bowling/bowler.ts';
import type { Rng } from '../physics/rng.ts';
import type { StateSide } from './shield.ts';
import { australianName } from './names.ts';

/**
 * The eight Test nations. Teams share one numbering with the states (0-5), so
 * a Test is an ordinary fixture: Australia is AUS_TEAM (6), then the rest in
 * the order below.
 *
 * `reputation` (0-1,000) is where each starts. It comes from ten years of real
 * Tests (December 2016 to December 2026, 398 matches): half how good the
 * results were for the opposition faced, half how many Tests were won. It then
 * sits in three rough tiers: Australia, India and England at the top, South
 * Africa on the border, New Zealand, Pakistan and Sri Lanka in the second,
 * West Indies in the third.
 */
export interface Nation extends StateSide {
  reputation: number;
  /** What their cricket is known for, for the scouting screen. */
  style: string;
  /** Hosts from June to August rather than October to March. */
  winter?: boolean;
  ball: BallBrand;
  /** Test grounds, in the order a touring side visits them. */
  grounds: string[];
  /** Ability added to these kinds of specialist (the rest give a little back). */
  strong: BowlerStyle[];
  /** Attribute leanings, before a player is scaled to their ability: a shape, not extra quality. */
  bat: Lean;
  bowl: Lean;
  /** Squad places that differ from the usual sixteen (index into SQUAD_SLOTS). */
  places?: Record<number, SquadPlace>;
  names: (rng: Rng) => string;
}
export interface SquadPlace { archetype: Archetype; allRounder?: boolean }

/** A touring party of sixteen: two keepers, six batters, two all-rounders, four quicks and two spinners. */
export const SQUAD_SLOTS: SquadPlace[] = [
  { archetype: 'opener' }, { archetype: 'opener' }, { archetype: 'topOrder' }, { archetype: 'strokeMaker' }, { archetype: 'middleOrder' }, { archetype: 'anchor' },
  { archetype: 'keeper' }, { archetype: 'keeper' },
  { archetype: 'fastMedium', allRounder: true }, { archetype: 'offSpin', allRounder: true },
  { archetype: 'fast' }, { archetype: 'fast' }, { archetype: 'fastMedium' }, { archetype: 'fastMedium' },
  { archetype: 'offSpin' }, { archetype: 'legSpin' },
];

const pick = <T>(rng: Rng, xs: T[]): T => xs[Math.floor(rng.next() * xs.length) % xs.length];
const from = (first: string, last: string) => {
  const f = first.split(' '), l = last.split(' ').map((x) => x.replace(/_/g, ' '));
  return (rng: Rng) => `${pick(rng, f)} ${pick(rng, l)}`;
};

const englishNames = from(
  'Harry George Oliver Jack Charlie Freddie Tom Will James Ben Sam Joe Alfie Archie Edward Henry Rory Dominic Lewis Matthew Callum Jamie Toby Adam Luke Josh Rehan Imran Jacob Louis',
  'Ashworth Barraclough Birtles Blenkinsop Cartwright Clegg Collingham Dewhurst Eastwood Farrow Fenwick Grimshaw Hathersage Haworth Holroyd Kershaw Langdale Lockwood Marsden Naylor Openshaw Pickering Ramsbottom Rushworth Shackleton Southgate Thackray Tattersall Wainwright Whitaker Winstanley Hussain Akhtar Chaudhry');
const indianNames = from(
  'Aarav Abhinav Aditya Ajay Akshat Amit Anand Arjun Ashwin Deepak Devdutt Gaurav Harsh Ishaan Karthik Kunal Manish Mayur Naveen Nitin Pranav Prateek Raghav Rajat Rohan Sahil Sanjay Shreyas Siddharth Suresh Tushar Varun Vivek Yash',
  'Agarwal Banerjee Bhandari Bhosale Chatterjee Chauhan Choudhary Deshmukh Dubey Ganguli Gokhale Iyengar Jadhav Joshi Kulkarni Kumar Mishra Mukherjee Naidu Nair Pandey Patel Pawar Rajan Rana Rathore Reddy Saxena Shetty Shukla Subramaniam Thakkar Tiwari Verma');
const southAfricanNames = from(
  'Aiden Andile Anrich Dean Duan Francois Gerhard Hendrik Jaco Johan Keagan Kagiso Kyle Lungelo Marco Neil Pieter Quinton Reeza Ruan Ryno Sipho Temba Thabo Tristan Wiaan Willem Wihan Zubayr Bongani',
  'Bezuidenhout Botha Coetzee Cronje de_Beer de_Villiers Dlamini du_Toit Engelbrecht Erasmus Fourie Grobler Hendricks Jansen Khumalo Kruger Labuschagne le_Roux Mabuza Malan Mokoena Naidoo Ndlovu Nel Ngcobo Olivier Petersen Potgieter Pretorius Sithole Steenkamp van_Wyk van_Zyl Viljoen');
const newZealandNames = from(
  'Aidan Ajaz Ben Blair Brett Caleb Cole Daryl Devon Doug Finn Glenn Hamish Henry Jacob Jeet Kane Kyle Lachie Logan Matt Michael Mitchell Nathan Nikau Rachin Scott Tama Tim Tom Will Wiremu',
  'Aldridge Appleby Astle Brocklehurst Caddick Carruthers Cavanagh Dalzell Drummond Fairweather Gillespie Hamill Heke Henderson Hira Kingi Larsen Mackay McKenzie Milburn Ngata Paterson Patel Rangi Rutherford Sefton Strachan Tamihana Tapsell Tuala Wakefield Wharton Wilkie');
const pakistaniNames = from(
  'Abdullah Ahsan Aamer Asad Azhar Babar Bilal Danish Faheem Fakhar Haider Hamza Haris Hasan Iftikhar Imad Junaid Kamran Khurram Mohsin Nauman Noman Omair Sajid Salman Sarfaraz Saud Shaheen Shoaib Taimur Usama Waqar Yasir Zahid',
  'Abbasi Afzal Ahmed Akram Ali Anwar Arshad Ashraf Aslam Bajwa Butt Cheema Farooq Gul Hafeez Hussain Iqbal Jamal Javed Khan Khattak Latif Mahmood Malik Mehmood Mirza Niazi Qureshi Rafiq Raza Riaz Shafiq Shah Siddiq Tanveer Yousaf');
const sriLankanNames = from(
  'Asitha Avishka Bhanuka Chamika Charith Danushka Dasun Dhananjaya Dilshan Dimuth Dinesh Kamindu Kasun Kusal Lahiru Lasith Maheesh Milan Nuwan Oshada Pasindu Pathum Prabath Praveen Ramesh Sadeera Tharindu Thisara Vishwa Wanindu',
  'Abeysekara Amarasinghe Bandara Bandaranayake Chandrasekara Dias de_Silva Dissanayake Ekanayake Fernando Gamage Gunaratne Gunawardena Herath Jayasinghe Jayawickrama Karunaratne Kumara Liyanage Madushanka Mendis Nissanka Perera Pushpakumara Rajapaksa Ranasinghe Ratnayake Samarawickrama Senanayake Thilakaratne Udawatte Weerasinghe Wijesinghe');
const westIndianNames = from(
  'Akeem Alick Alzarri Andre Brandon Carlos Darren Devon Dwayne Evin Gudakesh Jayden Jermaine Jomel Joshua Kavem Keacy Kemar Keon Kirk Kraigg Marlon Mikyle Nicholas Oshane Raymon Romario Roston Shamar Shane Shannon Shimron Tagenarine Tevin',
  'Alleyne Ambris Baptiste Beckles Bishop Blackman Braithwaite Brathwaite Browne Campbell Charles Clarke Cumberbatch Dowrich Edwards Forde Francis Gabriel Greaves Griffith Haynes Holder Hosein Jaggernauth Joseph King Lewis Mohammed Motie Persaud Phillip Pierre Ramdin Roach Seales Sinclair Springer Warrican Walcott');

/** Good players of spin: quick feet, soft hands and the sweep. */
const VS_SPIN: Lean = { footwork: 1.5, 'f.sweep': 2, 'f.flick': 1, 'b.cut': 0.5 };

export const NATIONS: Nation[] = [
  {
    id: 'aus', name: 'Australia', short: 'AUS', ground: 'perth', colour: '#e8b200', reputation: 960, ball: 'Kookaburra', grounds: ['perth', 'adelaide', 'mcg', 'scg', 'gabba'],
    style: 'Balanced, with express bowlers, strong players of pace and correct stroke-makers.', strong: ['fast'],
    bat: { technique: 0.7, 'b.pull': 1, 'b.cut': 1, 'b.defence': 0.7, 'f.drive': 0.5 }, bowl: { pace: 0.7, bounce: 0.7 },
    names: australianName,
  },
  {
    id: 'ind', name: 'India', short: 'IND', ground: 'mumbai', colour: '#2374c6', reputation: 950, ball: 'SG', grounds: ['mumbai', 'chennai', 'kolkata', 'ranchi', 'ahmedabad'],
    style: 'Gifted spinners, and batters who are at home against spin.', strong: ['offSpin', 'legSpin'],
    bat: VS_SPIN, bowl: { spin: 1, flight: 0.7 }, places: { 13: { archetype: 'offSpin' } }, names: indianNames,
  },
  {
    id: 'eng', name: 'England', short: 'ENG', ground: 'lords', colour: '#27408b', reputation: 930, winter: true, ball: 'Dukes', grounds: ['birmingham', 'lords', 'nottingham', 'leeds', 'theoval'],
    style: 'Swing bowlers and technically correct batsmen.', strong: ['fastMedium'],
    bat: { technique: 1.5, 'f.defence': 0.7, 'f.drive': 0.7 }, bowl: { outswing: 1.7, inswing: 1.5 }, places: { 11: { archetype: 'fastMedium' } }, names: englishNames,
  },
  {
    id: 'sa', name: 'South Africa', short: 'RSA', ground: 'centurion', colour: '#00724e', reputation: 870, ball: 'Kookaburra', grounds: ['centurion', 'durban', 'johannesburg', 'capetown'],
    style: 'Fast bowlers, and the best fielding side in the world.', strong: ['fast'],
    bat: { catching: 2, agility: 2, throwing: 2 }, bowl: { pace: 0.7, bounce: 1, seam: 0.5, catching: 1.5, agility: 1.5, throwing: 1.5 }, places: { 12: { archetype: 'fast' } }, names: southAfricanNames,
  },
  {
    id: 'nz', name: 'New Zealand', short: 'NZ', ground: 'wellington', colour: '#3d4650', reputation: 800, ball: 'Kookaburra', grounds: ['wellington', 'christchurch', 'hamilton', 'tauranga'],
    style: 'Balanced: seam and swing at fast-medium, gritty batsmen, and strong minds.', strong: ['fastMedium'],
    bat: { determination: 1.7, composure: 1.5, concentration: 1.5, 'f.defence': 0.7, 'b.defence': 0.7 }, bowl: { seam: 1, outswing: 1, inswing: 0.7, determination: 1.5, composure: 1.2, concentration: 1.2, decisions: 0.7 },
    places: { 11: { archetype: 'fastMedium' } }, names: newZealandNames,
  },
  {
    id: 'pak', name: 'Pakistan', short: 'PAK', ground: 'rawalpindi', colour: '#0b6b3a', reputation: 690, ball: 'Kookaburra', grounds: ['karachi', 'multan', 'lahore', 'rawalpindi'],
    style: 'Swing bowlers with something extra, and good players of spin.', strong: ['fastMedium'],
    bat: VS_SPIN, bowl: { inswing: 1.8, outswing: 1.3, yorker: 1 }, names: pakistaniNames,
  },
  {
    id: 'sl', name: 'Sri Lanka', short: 'SL', ground: 'galle', colour: '#3b2fa0', reputation: 680, ball: 'Kookaburra', grounds: ['galle', 'colombo', 'kandy', 'psara'],
    style: 'Spinners and crafty medium pacers, and strong players of spin.', strong: ['offSpin', 'legSpin', 'medium'],
    bat: VS_SPIN, bowl: { spin: 0.8, flight: 0.7, control: 0.7 }, places: { 8: { archetype: 'medium', allRounder: true }, 11: { archetype: 'medium' }, 13: { archetype: 'offSpin' } }, names: sriLankanNames,
  },
  {
    id: 'wi', name: 'West Indies', short: 'WI', ground: 'bridgetown', colour: '#7b0f2b', reputation: 560, winter: true, ball: 'Dukes', grounds: ['bridgetown', 'northsound', 'kingston', 'portofspain'],
    style: 'Quality pace, and powerful batsmen who hit big.', strong: ['fast', 'fastMedium'],
    bat: { strength: 2, 'f.loftedDrive': 2, 'b.pull': 1, aggression: 1.5, flair: 1 }, bowl: { pace: 0.5, bounce: 0.7, bouncer: 0.7 }, places: { 5: { archetype: 'hitter' }, 12: { archetype: 'fast' } }, names: westIndianNames,
  },
];

export const NATION_BASE = 6;
/** Australia's team number (states are 0-5). */
export const AUS_TEAM = NATION_BASE;
export const isNation = (team: number): boolean => team >= NATION_BASE;
export const nationOf = (team: number): Nation => NATIONS[team - NATION_BASE];
