import type { Rng } from '../physics/rng.ts';

/**
 * Australian cricketers' names: mostly Anglo-Celtic, a good share with
 * subcontinental (Indian, Sri Lankan, Pakistani) heritage, some Muslim names
 * and the odd Mediterranean or other European one. First and last names
 * usually come from the same background; now and then they mix.
 */
const ANGLO_FIRST = [
  'Jack', 'Tom', 'Will', 'Sam', 'Josh', 'Matt', 'Mitch', 'Cam', 'Nathan', 'Liam', 'Ben', 'Ryan', 'Jake', 'Lachlan', 'Hamish', 'Angus',
  'Riley', 'Cooper', 'Jordan', 'Brodie', 'Travis', 'Daniel', 'James', 'Oliver', 'Harry', 'Charlie', 'Max', 'Henry', 'Fergus', 'Callum',
  'Blake', 'Kurtis', 'Jarrod', 'Scott', 'Aaron', 'Bailey', 'Corey', 'Dylan', 'Ethan', 'Finn', 'Hugh', 'Isaac', 'Jayden', 'Kieran', 'Luke',
  'Mackenzie', 'Nick', 'Patrick', 'Rhys', 'Sean', 'Tyler', 'Wes', 'Xavier', 'Zac', 'Archie', 'Beau', 'Caleb', 'Darcy', 'Flynn', 'Jesse',
  'Lewis', 'Marcus', 'Noah', 'Owen', 'Reece', 'Tim', 'Toby', 'Ashton', 'Brendan', 'Clint', 'Declan', 'Gus', 'Jai', 'Kane', 'Logan',
];
const ANGLO_LAST = [
  'Abercrombie', 'Allsop', 'Bartlett', 'Beattie', 'Blackwood', 'Bowden', 'Bradshaw', 'Brennan', 'Burgess', 'Callaghan', 'Carmody', 'Chalmers',
  'Coates', 'Connolly', 'Cotterill', 'Cranston', 'Dalgleish', 'Dawson', 'Donnelly', 'Doyle', 'Duffield', 'Ellis', 'Fairbairn', 'Fitzgerald',
  'Fletcher', 'Gallagher', 'Garrard', 'Gibbons', 'Gorman', 'Hadley', 'Halloran', 'Harding', 'Hargreaves', 'Hassett', 'Hennessy', 'Hogarth',
  'Holloway', 'Hutchins', 'Kearney', 'Kennedy', 'Kirkwood', 'Lambert', 'Lawson', 'Lockyer', 'McAllister', 'McCabe', 'McDermott', 'McKenna',
  'McLeod', 'Maddox', 'Mallett', 'Merrick', 'Moody', 'Morrow', 'Mulligan', 'Nolan', 'Oakes', "O'Brien", "O'Connell", "O'Keefe", 'Parkes',
  'Pearce', 'Pemberton', 'Prendergast', 'Quinlan', 'Rafferty', 'Redmond', 'Rowe', 'Ryder', 'Scanlon', 'Sheridan', 'Slater', 'Stanton',
  'Sutcliffe', 'Tasker', 'Thornton', 'Tolhurst', 'Trimble', 'Vickers', 'Walsh', 'Ward', 'Whelan', 'Whitfield', 'Wilcox', 'Wylie', 'Yates',
  'Barrington', 'Castle', 'Denholm', 'Everett', 'Fraser', 'Galloway', 'Harrington', 'Irving', 'Jardine', 'Kelso', 'Lindsay', 'Munro',
  'Ogilvie', 'Purcell', 'Rennie', 'Sinclair', 'Tierney', 'Urquhart', 'Waddell', 'Brady', 'Corrigan', 'Dunne', 'Egan', 'Flanagan',
];
const SUB_FIRST = [
  'Arjun', 'Rohan', 'Nikhil', 'Jasdeep', 'Aryan', 'Kunal', 'Sahil', 'Vikram', 'Rahul', 'Ishaan', 'Karan', 'Aditya', 'Pranav', 'Gurinder',
  'Manpreet', 'Harnoor', 'Jaskaran', 'Siddharth', 'Varun', 'Anirudh', 'Dhruv', 'Kabir', 'Dineth', 'Kasun', 'Pasindu', 'Tharindu', 'Ravindu',
  'Akash', 'Navjot', 'Parth', 'Raghav', 'Samarth', 'Tejas', 'Yash',
];
const SUB_LAST = [
  'Sharma', 'Patel', 'Singh', 'Gill', 'Sandhu', 'Dhillon', 'Kumar', 'Reddy', 'Rao', 'Iyer', 'Nair', 'Menon', 'Perera', 'Fernando', 'Silva',
  'Joshi', 'Mehta', 'Kapoor', 'Grewal', 'Sidhu', 'Bhatia', 'Chopra', 'Desai', 'Jayasuriya', 'Wickramasinghe', 'Rathnayake', 'Bains', 'Sekhon',
  'Venkatesh', 'Pillai',
];
const MUSLIM_FIRST = ['Fawad', 'Imran', 'Hamza', 'Bilal', 'Zain', 'Ali', 'Omar', 'Yusuf', 'Ayaan', 'Usman', 'Saad', 'Faisal', 'Haris', 'Ibrahim', 'Rayyan', 'Zaid'];
const MUSLIM_LAST = ['Khan', 'Ahmed', 'Hussain', 'Malik', 'Qureshi', 'Rahman', 'Siddiqui', 'Javed', 'Mirza', 'Sheikh', 'Aziz', 'Iqbal', 'Karim', 'Nawaz'];
const OTHER_FIRST = ['Nick', 'Chris', 'Luca', 'Marco', 'Stefan', 'Peter', 'George', 'Alex', 'Anthony', 'Michael'];
const OTHER_LAST = ['Papadopoulos', 'Kontos', 'Romano', 'Rossi', 'Vlahos', 'Costa', 'Marinelli', 'Kovac', 'Novak', 'Andreou', 'Nguyen', 'Tran', 'De Luca'];

const pick = <T>(rng: Rng, xs: T[]): T => xs[Math.floor(rng.next() * xs.length) % xs.length];

/** One name. */
export function australianName(rng: Rng): string {
  const r = rng.next();
  const [f, l] = r < 0.75 ? [ANGLO_FIRST, ANGLO_LAST] : r < 0.9 ? [SUB_FIRST, SUB_LAST] : r < 0.96 ? [MUSLIM_FIRST, MUSLIM_LAST] : [OTHER_FIRST, OTHER_LAST];
  // Second-generation families often give an Anglo first name.
  const first = f !== ANGLO_FIRST && rng.next() < 0.12 ? pick(rng, ANGLO_FIRST) : pick(rng, f);
  return `${first} ${pick(rng, l)}`;
}
