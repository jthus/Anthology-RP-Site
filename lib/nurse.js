// The nurse's patients: what they can have, what they say, and who they are. Nothing here touches the database (lib/visits-db.js does).

export const ASK = 3;            // questions for each patient
export const TIP = 5;            // dollars when the nurse is right

// open: what they come in with. ask: how the nurse asks. yes: how they answer when they have it.
const S = (id, name, ask, open, yes) => ({ id, name, ask, open, yes });
export const SIGNS = [
  S('fever', 'Fever', 'Do you have a fever?', ['I’m burning up. Then I’m freezing again.', 'I’ve had a fever since last night.'], ['Yeah, since last night.', 'I think so. I’m freezing.', 'Yes. I’m sweating through everything.']),
  S('headache', 'Headache', 'Does your head hurt?', ['My head’s killing me.', 'I’ve had a headache all day.'], ['Yeah, really bad.', 'Yes. Can you talk a bit quieter?', 'Yeah, right behind my eyes.']),
  S('cough', 'Cough', 'Any cough?', ['I can’t stop coughing.', 'This cough won’t go away.'], ['Yeah, all day.', 'Yes. I couldn’t sleep because of it.', 'Yeah, and it hurts.']),
  S('vomit', 'Throwing up', 'Have you thrown up?', ['I’ve been throwing up all night.', 'I just threw up outside. Sorry.'], ['Twice.', 'On the bus. Don’t ask.', 'Yeah, this morning.']),
  S('stomach', 'Stomach pain', 'Does your stomach hurt?', ['My stomach hurts so bad.', 'Something’s wrong with my stomach.'], ['Yeah, it’s the worst part.', 'Yes. I can’t eat anything.', 'Yeah, since yesterday.']),
  S('dizzy', 'Dizzy', 'Are you dizzy?', ['The room keeps spinning.', 'I almost fell over on the way here.'], ['Yeah, when I stand up.', 'Yes. I had to hold on to the wall.', 'A little. Can I sit down?']),
  S('rash', 'Rash', 'Any rash?', ['I’ve got this rash and it itches.', 'Look at my arm. What is that?'], ['Yeah, on my arms.', 'Yes, on my back. Is that bad?', 'Yeah, it started this morning.']),
  S('light', 'Light hurts', 'Does light bother you?', ['Can you turn the lights down? It hurts.', 'I can’t look at anything bright.'], ['Yeah. Can you turn that lamp off?', 'Yes, I had to close the curtains.', 'Yeah, it’s way too bright in here.']),
  S('throat', 'Sore throat', 'Is your throat sore?', ['My throat hurts when I swallow.', 'My throat’s so sore I can barely talk.'], ['Yeah, it hurts when I talk.', 'Yes. Even water hurts.', 'Yeah, since I woke up.'])
];
export const NO = ['No.', 'No, that’s fine.', 'Not that I noticed.', 'No, not really.'];

// Every sign fits four to six of these. No first answer ever leaves only one of them, and three good questions always get there.
// Changing a single sign can break that: _test/nurse.html checks it.
const I = (id, name, say, ...signs) => ({ id, name, say, signs });
export const ILLS = [
  I('flu', 'Flu', 'the flu', 'fever', 'headache', 'cough', 'light', 'throat'),
  I('bronchitis', 'Bronchitis', 'bronchitis', 'headache', 'cough', 'vomit', 'dizzy', 'throat'),
  I('food', 'Food poisoning', 'food poisoning', 'headache', 'vomit', 'stomach', 'rash'),
  I('migraine', 'Migraine', 'a migraine', 'headache', 'stomach', 'dizzy', 'light'),
  I('allergy', 'Allergy', 'an allergy', 'cough', 'stomach', 'rash', 'light', 'throat'),
  I('stomach_flu', 'Stomach flu', 'the stomach flu', 'fever', 'vomit', 'stomach', 'dizzy', 'throat'),
  I('strep', 'Strep throat', 'strep throat', 'fever', 'headache', 'vomit', 'rash', 'throat'),
  I('measles', 'Measles', 'measles', 'fever', 'cough', 'rash', 'light'),
  I('heatstroke', 'Heatstroke', 'heatstroke', 'fever', 'headache', 'dizzy', 'light'),
  I('pneumonia', 'Pneumonia', 'pneumonia', 'fever', 'cough', 'vomit', 'stomach', 'dizzy')
];
export const signOf = id => SIGNS.find(s => s.id === id) || null;
export const illOf = id => ILLS.find(i => i.id === id) || null;

// Who comes in. body: so the game can pick somebody who looks like it. Only bodies the game says it has come in (men, as long as it says nothing).
const W = (id, name, body) => ({ id, name, body });
export const PEOPLE = [
  W('work_jacket', 'Man in a work jacket', 'man'), W('backpack', 'Woman with a backpack', 'woman'), W('old_man', 'Old man', 'man'), W('suit_woman', 'Woman in a suit', 'woman'), W('driver', 'Delivery driver', 'man'),
  W('raincoat', 'Man in a raincoat', 'man'), W('suit_man', 'Man in a suit', 'man'), W('cook', 'Cook', 'man'), W('waitress', 'Waitress', 'woman'), W('student', 'Student', 'man'), W('old_woman', 'Old woman', 'woman')
];
export const RIGHT = ['You were right, it’s %. Thanks.', 'The doctor says it’s %, just like you said. Thank you.', 'It’s %. Good thing you caught it.'];
export const WRONG = ['The doctor says it’s %. But thanks for sending me in.', 'It was %, but at least I got to see the doctor.', 'Turns out it’s %. Thanks anyway.'];
