/* ══════════════════════════════════════════════════════════════
   Eight fragments, left in eight stone cairns by the walker who
   was here before. They are short on purpose: this is a game about
   looking at a place, and text is what you read instead of looking.
   ══════════════════════════════════════════════════════════════ */

export const FRAGMENTS = [
  {
    roman: 'I',
    site: 'LANDFALL',
    title: 'First light',
    body: [
      'Set down on the strand at 04:20 local. Instrument nominal. The survey writes itself as I walk — twenty metres to either side, no more, which the manual calls a limitation and I am beginning to call a pace.',
      'Everything past that is contour lines. I can see the shape of the hill I have not climbed. I cannot see what colour it is.',
    ],
  },
  {
    roman: 'II',
    site: 'THE LOW MEADOW',
    title: 'On the accuracy of contours',
    body: [
      'The chart said this was a slope of eleven degrees. It is. The chart did not say that the grass here grows in one direction, all of it, the way hair lies.',
      'I have written "meadow" in the log. I want to note that "meadow" is doing an enormous amount of work.',
    ],
  },
  {
    roman: 'III',
    site: 'THE SHELF',
    title: 'Sounding',
    body: [
      'Swam the channel. The floor drops away in three steps like a stair, and where the light stops the water goes the colour of an unlit room.',
      'The survey does not care that I was frightened. It recorded the same depth it would have recorded if I had not been.',
    ],
  },
  {
    roman: 'IV',
    site: 'THE TERMINATOR',
    title: 'The line',
    body: [
      'This moon does not turn. There is a line on it where the day stops, and I have been walking along that line for two days now with one cheek warm.',
      'North of here it is morning forever. South of here it has been night since before anything was here to call it that.',
    ],
  },
  {
    roman: 'V',
    site: 'NIGHTSIDE BASIN',
    title: 'KEL, gibbous',
    body: [
      'On the dark side the ground gives back the little light there is, and the crystals do the rest. You can read by them. I have been reading by them.',
      'KEL sits three-quarters full and never moves. Nine hundred survey hours and I have not once thought of it as a landmark. It is the largest object I will ever stand under and I filed it as weather.',
    ],
  },
  {
    roman: 'VI',
    site: 'THE HIGH RIDGE',
    title: 'Ninety-one percent',
    body: [
      'From up here I can see almost everything I have done. It is a stain of colour on a blue-grey drawing, and it is shaped exactly like my own indecision — wide where I dithered, thin where I was sure.',
      'Nine percent left. I have stopped.',
      'Not out of despair. I want to be precise, because precision was the job. I stopped because I worked out what the chart is for, and it is not for the chart.',
    ],
  },
  {
    roman: 'VII',
    site: 'THE ICE',
    title: 'Why there are cairns',
    body: [
      'A survey is a record that someone was somewhere. That is the whole of it. The contours are incidental; anything with an instrument could have made the contours.',
      'So I have spent the remaining season stacking stones, which no instrument would ever do, in eight places I could not stop thinking about.',
      'If you are reading this you have walked to seven of them. You did not have to.',
    ],
  },
  {
    roman: 'VIII',
    site: 'THE ANTIPODE',
    title: 'Periplus',
    body: [
      'The word means a sailing-around. Not a map — the older thing a map is made of. A list of what you passed, in the order you passed it, written by someone who was there.',
      'I never left. There was no ship coming and I knew that when I set down, and I would like the record to show that I finished anyway, in my own way, on the far side of a small world with the light behind me.',
      'You have the same instrument I had. It only writes where you stand.',
      'So stand somewhere.',
    ],
  },
];

export const MILESTONES = [
  [0.05, 'Survey underway'],
  [0.10, 'One tenth charted'],
  [0.25, 'A quarter charted'],
  [0.40, 'Two fifths charted'],
  [0.50, 'Half the moon is real'],
  [0.65, 'Two thirds charted'],
  [0.80, 'Four fifths charted'],
  [0.91, 'Ninety-one percent — where they stopped'],
  [0.99, 'The periplus is closed'],
];

export const ENDING = [
  'You stood in eight places. The instrument wrote it down, because that is all it can do.',
  'The rest of the moon is still contour lines, and will be until someone walks it.',
];
