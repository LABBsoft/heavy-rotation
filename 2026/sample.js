// Demo only. All photos are borrowed from the previous edition.
const photos = import.meta.glob('../2025/photos/*.webp', { eager: true, import: 'default' })
const photo = key => photos['../2025/photos/' + key + '.webp']

export const groups = [
  { name: 'Soccer', tint: '#ffdaa0', seed: 37 },
  { name: 'Toronto', tint: '#c0e3ff', seed: 73 },
  { name: 'Volleyball', tint: '#dbcaff', seed: 113 }
]
export const invites = {
  orbit: groups.map(g => g.name),
  duo: ['Soccer', 'Toronto'],
  soccer: ['Soccer'], toronto: ['Toronto'], volleyball: ['Volleyball']
}

const picks = {
  a:['Blue Rev','Album'], b:['Severance','TV'], c:['Balatro','Game'],
  d:['Piranesi','Book'], e:['Past Lives','Film'], f:['The Bear','TV'],
  g:['In Rainbows','Album'], h:['The Left Hand of Darkness','Book'],
  i:['Challengers','Film'], j:['Hades','Game'], k:['Pink Moon','Album'],
  l:['Perfect Days','Film'], m:['The Dispossessed','Book'], n:['Blue Prince','Game'],
  o:['Andor','TV'], p:['Casiopea','Album'], q:['Anatomy of a Fall','Film'],
  r:['The Great Believers','Book'], s:['Sable','Game'], t:['The Rehearsal','TV']
}

function friend(name, groups, pictures, order, blurb, note) {
  return {
    name, groups: groups.split(' '), photos: pictures.split('|').map(photo),
    favourites: [...order].map(key => picks[key]), blurb, note
  }
}

export const people = [
  friend('Gabby', 'Soccer Toronto', 'gabby_beach|gabby_blue|tea_gabby', 'aldbiegcjf',
    'I carried a little camera everywhere this summer. By September I had 400 pictures of my friends eating outside.',
    'Blue Rev was the soundtrack to every drive home with the windows down.'),
  friend('Luciano', 'Soccer Toronto Volleyball', 'luc_stance|vball_win|croatia_cookout', 'cpkbfiahjl',
    'We finally got a regular game going on Thursdays. I think I looked forward to the pizza afterwards just as much.',
    'I made the mistake of installing Balatro on my phone.'),
  friend('Avery', 'Soccer Volleyball', 'avery_cfl|avery_cfl_2|beach_avery', 'ijnglrehcb',
    'My first year keeping a movie diary. Apparently I really like sports movies and really hate rating things.',
    'I went straight from the theatre to booking a tennis court.'),
  friend('Reid', 'Soccer Toronto', 'reids_first_beer|bill_and_reid|reid_julia_wedding', 'goknmpjqca',
    'My big project was fixing up an old turntable. My tiny apartment now has a very large record collection.',
    'Weird Fishes sounds even better through the wall from the kitchen.'),
  friend('Khamil', 'Soccer Volleyball', 'kham_2025_photo|khamil_carcosa', 'ncbsgkmrdo',
    'I started a Sunday puzzle club with a couple of neighbours. It has slowly turned into a brunch club.',
    'I filled a whole notebook trying to map this game.'),
  friend('Rowan', 'Soccer Toronto', 'rowan|rowan 2', 'kregnadoif',
    'This was the summer of the long way home. I found three new parks and one excellent bakery.',
    'Twenty-eight minutes is exactly how long my morning walk takes.'),
  friend('Nico', 'Soccer Volleyball', 'nico|vball_win', 'joplfqitgc',
    'Finally learned how to make pasta from scratch. Still figuring out how much flour to put on the counter.',
    'I kept coming back for the music.'),
  friend('Sam', 'Soccer', 'comish_boat|comish_dock', 'pojkqtamfb',
    'Most of my best days started on the dock and ended around a kitchen table.',
    'This record got passed around the whole cottage.'),
  friend('Julia', 'Toronto Volleyball', 'julia_pumpkin|julia_kiss', 'drmqfekhib',
    'I joined a library book club and accidentally became the person who brings a themed snack every month.',
    'I would love to walk around those halls for just one afternoon.'),
  friend('Sisley', 'Toronto Volleyball', 'sisley_castle|sisley sunset|sisley reid tilley', 'lerhkidgjt',
    'A year of train rides, missed connections and beautifully unplanned afternoons.',
    'I bought a little film camera the day after watching Perfect Days.'),
  friend('Angela', 'Toronto', 'angela_space|angela_patrick_monte_mileto|angela_patrick_diploma', 'oqabphclrf',
    'A lot of big milestones this year. Somehow the thing I remember most clearly is making pancakes on a rainy Tuesday.',
    'The last three episodes were a one-sitting affair.'),
  friend('Alyssa', 'Toronto Volleyball', 'shaver_moose|colombian_beach', 'hmerqpgsbt',
    'I read on the subway every morning and missed my stop an embarrassing number of times.',
    'I lent this one out in April and it is still making the rounds.'),
  friend('Charlie', 'Toronto Volleyball', 'charlie_kevin|dark_busride', 'fbtlrpojad',
    'Started cooking for friends once a month. The guest list grew faster than my collection of chairs.',
    'Our kitchen has adopted a strict policy of calling everyone chef.'),
  friend('Bill', 'Toronto', 'bill_and_reid|new_years_2024_stairs', 'tbsjacgqeh',
    'I got into live comedy and made it to a show almost every week.',
    'I have never paused a show so many times to call someone.'),
  friend('Callum', 'Toronto', 'callum_remi|three_blind_mice', 'sqhknatpgc',
    'I traded my bus pass for a bike and spent half the year exploring side streets.',
    'I could ride around in this game for hours.'),
  friend('Chin', 'Toronto Volleyball', 'thumbs_up_dr_chin|dr_chin', 'qbadmihglj',
    'Turns out the best way to make friends is to volunteer to bring the net.',
    'Our group chat debated the ending for a week.')
]
