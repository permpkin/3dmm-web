import { thumbnails } from '../thumbnails.ts';
import { EaselView } from './easel.ts';
import { Element } from './element.ts';
import { TextElement } from './widgets.ts';
import { textureCache } from './textureCache.ts';
import { modalSlot } from './modal.ts';
import { localizer } from '../localization.ts';
import { uiSounds } from './uiSounds.ts';
// --- talent book -----------------------------------------------------------
// Corkboard book + per-page portrait collage + spiral-ring overlay. The pages
// were "found" collectibles gated behind the building hub in the shipped
// product — with no hub to find them in, all 40 actor pages are browsable and
// the instructions page is dropped.
/** Page count — bits 1..40 of the page table (bit 0 was the TOC). */
export const TALENT_BOOK_PAGE_COUNT = 41;
/** Page bit -> actor index in .3th order — 'Maribella' sits at 26 ahead of
 *  Nakita; Henry, S'kelly and the three mascots have no page (null/skipped). */
export const TALENT_BOOK_ACTORS = [null, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16,
  18, 19, 20, 21, 22, 24, 25, 26, 23, 27, 28, 29, 30, 31, 33, 34, 35, 36, 37, 38, 39, 40, 41];
/** Per-page bitmap bounds (left,top,w,h) — deviations from the common 42,60 box. */
export const TALENT_PAGE_LAYOUT = { 3: [43, 60, 548, 359] };
/** Actor portfolios keyed by page bit — the retail product shipped a real
 *  Background paragraph + Dream Roles list per page (the open-source
 *  snapshot's BIO.CHT still held "text to come" placeholders; this text is
 *  transcribed from the shipped game via the 3DMM community wiki). */
export const TALENT_BOOK_BIOS = {
  1: { bg: "Alexander was a famous singer in Holland, known for his remakes of Village People tunes and fancy dance steps. He was often on television and won several European music competitions, making him a music hero in his country.", roles: "Librarian; Food Critic; Explorer" },
  2: { bg: "Augustin emerged from a dusty time capsule 42 years ago. He's originally from ancient Rome, where he sang in the court of emperors. But then another war started, so he took deep breaths until he shrunk so small that he could crawl into a jar. Centuries later, a little Italian kid accidentally dug up the jar. It took Augustin awhile to adjust to the modern world—especially TV. Eventually Augustin got a job delivering singing telegrams.", roles: "Opera Singer; Cop; Home Safety Inspector" },
  3: { bg: "Bella is a math teacher. At school, she is always just so—she smiles politely, speaks politely, and teaches just the right things in just the right way. But away from school, Bella is different. She does what she loves, which is to make people laugh. No one, not even her parents, knows that Bella does a comedy act three nights a week at a local Mexican restaurant. No wonder she looks so tired in class!", roles: "Madame Spooky; Street Fair Entertainer; Tourist" },
  4: { bg: "Benedict is 31 and it is a miracle. From the time he was a kid, he loved chemistry. His concoctions bubbled and spewed in blues and greens. Then, in a high school chemistry lab, the blue-green haze turned black, and then there was an awesome explosion. Benedict's burns are still healing, but he's glad he survived.", roles: "Back-to-Life Mummy; Injured Victim; Ancient Mummy" },
  5: { bg: "Billy is a cook at a seafood restaurant in Toronto. He lives in the big city now, but he comes from a fisherman's family in a tiny town in Nova Scotia. At the restaurant he loves to prepare fish, because it reminds him of his days fishing with his family. His love of fish is second only to his true passion, dancing. Billy's such a good dancer that they say he can even make his fish dance.", roles: "General; Foreman; Flea Market Manager" },
  6: { bg: "Bino is 24 years old and comes from an Ibo family in Nigeria. While dabbling in amateur theater productions, he made his real living selling toothpaste with his family in the marketplaces of his hometown. Once he saved enough money, he moved to the United States—New York City!—hoping to continue in the theater, but landed a role in a McZee film instead!", roles: "Tutor; Street Entertainer; Music Master" },
  7: { bg: "Bo is from Africa. Even as a baby he was never little. He ate only natural food. loved to wrestle with the other boys in his town. Bo was so good and grew so strong that he became the champion kick boxer in his town. But Bo wanted to be really famous, not just as a kick boxer, but as a star. But how would he be discovered?", roles: "Dentist; Astronaut; Tour Coordinator" },
  8: { bg: "Bongo came to the United States from Germany to go to college. Because his real name was so long and hard to pronounce, friends nicknamed him B.O.N.G.O. One day, the famous director McZee came to visit one of Bongo's drama classes. He thought that Bongo had real talent and decided to feature him in his next movie. Bongo was thrilled because he was able to get McZee's autograph for his family.", roles: "Twin Brother; Police Officer; Private Carrier" },
  9: { bg: "Charlie was born in Harlem, New York. He makes straight A's and is such an exceptional athlete, he has a basketball scholarship to Syracuse University. Charlie is good at throwing, but he's really good at jumping. He can jump so high that he can touch the ceiling in any building.", roles: "Skeleton; Lava Lamp Salesperson; Tourist" },
  10: { bg: "Christina has spent 3 of her 23 years as a museum curator in New York City. One day while Christina was admiring some Picassos, she bumped into someone who was in the museum filming a movie. It was the famous young movie director Melanie. They started talking about art, and ended up talking about movies. Melanie thought Christina had a lot of great ideas about movie making. Now Christina lives in Imaginopolis, doing the things she did in real life—on camera!", roles: "Singer; Home Owner; Detective" },
  11: { bg: "Claudia was born in a small, out-of-the-way village in India 33 years ago. She comes from a long line of story—tellers. In fact. her family travels around India holding story-telling bazaars. Even though Claudia loves the stories she grew up with, she wants to live dangerously so she'll have wild stories to tell her children.", roles: "Hippie; Cop; Pilot" },
  12: { bg: "Crash woke up 33 years ago on a deserted tropical island. He doesn't know how he got there or where he came from. He wants to become a famous actor so that maybe his inventor will see him and call.", roles: "Willy's Invention; Robot Cop; Flight Attendant" },
  13: { bg: "Eliza lives in Mexico where the water is turquoise clear. She is the oldest of nine children. When she isn't helping her mother in their store, she practices singing and dancing.", roles: "Hippie; Nurse; Explorer" },
  14: { bg: "Frank looks like a short kid—he's short and he wears his hair in the latest cut. But he's really 42. Frank also looks sad, because he's been misunderstood all his life. Even though he looks like a tough guy and he doesn't look very smart, he's really a sensitive, gentle guy who is not only smart, but also secretly writes songs — usually sad songs. He'd like to sing his songs, but because his nose almost covers his upper lip, the words come out all wrong.", roles: "Guinea Pig; Villain; Jungle Man" },
  15: { bg: "Gabriel is from Venice Beach, California. At age one, he can clearly say, “Way cool, dude!” His parents gave up trying to keep an eye on Gabriel when he was 6 months old because he was already crawling to the mall to try on new neon t-shirts and matching diapers.", roles: "Spooky's Youngest Son; Star; Young Native" },
  16: { bg: "Gregory is a typical 14-year-old class clown. He keeps his friends and teachers laughing with his jokes and imitations. He also likes playing with radio-controlled cars, collecting baseball cards, and playing basketball. His favorite subjects in school are social studies, geography and drama.", roles: "Magician; Newspaper Boy; Boy Scout" },
  17: { bg: "Gustave is a fun-loving Italian. As a shoe salesman in the small town of Portofino, Gustave sold thick-soled, industrial-quality shoes. He always wanted to break loose and have FUN, but he had his reputation to uphold. One day, Gustave found a pair of shoes with pointy toes and handsome leather soles. He tried on the shoes and suddenly began dancing—through the aisles, on the counter tops—he even danced with an old lady. Gustave kept dancing out into the street until he got home.", roles: "Butler; Cafe Waiter; Explorer" },
  18: { bg: "Hiro grew up in an orphanage in Sendai, Japan, and never knew his parents. Not one to dwell on the negative side of life, he would tell jokes and put on plays at the orphanage to help keep the other kids entertained. His dream was to one day make great movies that would entertain kids.", roles: "Food Tester; Member of the Kids' Mystery Club; Hot-air Balloon Pilot" },
  19: { bg: "Jeremy was born in Connecticut, in the United States, and he loves to exercise. At 29, he’s a great athlete and has been interviewed on sports television shows several times for winning races. When he started to act in commercials for tennis shoes and running clothes, a few movie producers thought he’d be great for some small parts in films, thanks to his natural acting ability.", roles: "Cook; Street Fair Participant; Prehistoric Man" },
  20: { bg: "Jerzy is a potato farmer from central Poland. He has eaten much of what he’s grown, so that now he always says, “Oomph” when he kneels to dig potatoes. He loves to tell jokes and dance to old Polish folk songs with his neighbors, a woman from Texas and a man from Ireland. When he was a boy, he dreamed of becoming a famous movie star, but that was a long time ago.", roles: "Gardener; Taxi Driver; Archeologist" },
  21: { bg: "Josephine is 27 years old and comes from Bangalore, India. Bangalore is a very progressive city in India and Josephine has tried many different careers there: modeling, sales, writing, acting... but upon acting in her first small part in a film, she knew she had found her true destiny—to be a movie star!", roles: "Palm Reader; Import Salesperson; Art Collector" },
  22: { bg: "Kim is supposed to be a quiet, proper, 12-year-old Japanese girl who behaves herself. Wrong. Kim wiggles constantly, will try anything once, and really wants to be a kid stunt actress.", roles: "Fortune Teller; Member of the Kids' Mystery Club; Prehistoric Girl" },
  23: { bg: "Martha was born in Paducah, Texas, a little town in the middle of nowhere. Being born in that town was a mistake. Most people there were quiet and had “good sense.” Not Martha—she was wacky and creative, wild and unpredictable. The folks in Texas still remember her as 'that wild thing.'", roles: "A Creepy, Scary Aunt; Mannequin; High-Flying Marketing Manager" },
  24: { bg: "Michael just graduated from high school in Chicago and is going to college in the fall. But this summer, Michael is concentrating on writing music. Mainly the blues. Michael should have been born on the Mississippi Delta—that’s how good his blues tunes are.", roles: "Sous-Chef; Messenger; Explorer" },
  25: { bg: "Mimi is a track star at her high school in Poughkeepsie, New York. Sometimes she runs so fast that it takes her a couple of city blocks to slow down and stop. Some people claim that she’s the fastest human being in the world.", roles: "Trick-or-Treater Dressed as Pirate; Tourist; Track Coach" },
  26: { bg: "Maribella was born 14 years ago in the fog of one of London’s inner boroughs. Maribella is bright and fun, but she has one problem—she loves to explore everywhere and everything. For example, last August she took the tour of Buckingham Palace. She was thrown out when a guard caught her exploring one of the closets in a private room. And not just any room. It was the bedroom of the queen!", roles: "Daughter in Spooky Family; Mannequin; Girl Scout" },
  27: { bg: "Nakita grew up with eight older brothers in the port city of St. Petersburg, Russia and learned to be very tough. To keep her brothers in line, she eventually took up karate and became the youngest Russian karate champion ever! Now nobody picks on Nakita.", roles: "Private Aerobic Instructor; Velcro Woman; Scuba Diving Instructor" },
  28: { bg: "Patrick was always the center of attention in his small hometown of Dunmore, Ireland. He loved to entertain people with jokes while he worked as a tourguide for a local glass factory. The factory was a major tourist attraction, and when a short film was made about it, Patrick stole the show. He realized then that he wasn't living up to his full potential in Dunmore, so he decided to go to the United States to make it in Hollywood.", roles: "Rich Cousin; Karate Expert; Explorer" },
  29: { bg: "Ramu was a leading dentist in Jaipur, India for several years and developed an international reputation. Before he knew it, actors and actresses from Hollywood were making the flight to India for that perfect \"Ramu smile.\" Business was so good that Ramu moved to Hollywood where he became 'Dentist to the Stars.'", roles: "Noisy Tenant; Car Salesman; Sky Diver" },
  30: { bg: "Randolph was born 47 years ago in Bristol, England. From a young age, he was fascinated by the weather, so he decided to pursue a career in meteorology. He became a weather man.", roles: "Mr. Spooky, the Father; Bodyguard; Life Insurance Salesman" },
  31: { bg: "Roxanne is 22 and grew up in Beijing, China. Her mother thought Roxanne had more yang than yin and fed her cucumbers and fruit to correct this imbalance. It didn’t work. Roxanne finished school and became a self-defense expert.", roles: "Hairdresser; Undercover Cop; Cockatoo Watcher" },
  32: { bg: "Salvador was born 14 years ago in Madrid. He has spent the last five years becoming a very cool teenager. He is seriously good with all the new computer games, he has the latest haircut, and all the girls think he is really special. But they don’t know just how special Salvador is.", roles: "Trick-or-Treater Dressed as Zorro; Member of the Kids' Mystery Club; Prehistoric Boy" },
  33: { bg: "Sebastian is 15 and loves baseball more than anything. Most of the time he plays sand-lot games with friends from school, but he dreams of becoming a professional baseball player in a few years.", roles: "Trick-or-Treater Dressed as an Alien; Pizza Delivery Boy; Boy Scout" },
  34: { bg: "Slam just turned 18 and has been in a couple of German-made movies. When he was a kid he attended an arts academy, but recently he was spotted by a talent scout at a fast-food restaurant in Berlin, where he drew huge crowds of people as he flipped the burgers in fancy triple and quadruple flips. Some of the movies he's been in are “Run, Burgerman, Run” and 'High School Flippin’ Fool.'", roles: "Exterminator; Burger Flipper; Crocodile Trainer" },
  35: { bg: "Timothy is from Athens, Greece. His family owns mills that make material for clothes. Timothy manages one of the mills. Growing up in Athens, Timothy saw many tourists from far-away places like Kansas, Los Angeles, and Arkansas. He liked their bright clothes but couldn't find any like them in Athens, so he decided to create his own fabrics and have them tailored into suits to match the ones the tourists wore when he was a child.", roles: "Spook Sleuth; Reporter; Naturalist" },
  36: { bg: "Valentine was born in Marseilles, France some 30 years ago. He left Marseilles on his 20th birthday and moved to Cannes, France hoping for his big film debut.", roles: "Annoying Neighbor; Detective; Voodoo Man" },
  37: { bg: "Venie was born in Naples, Italy. As a child he watched countless Dracula movies. When Venie was in his early 20s, he decided to have his front teeth capped with vampire fangs. Venie also fancies himself a great opera singer. Unfortunately, Venie, and only Venie, thinks he sings well. In fact, when Venie sings, dogs howl in protest and people shriek and run looking for ear plugs. Venie has a vision of someday doing a musical version of Dracula.", roles: "Dracula; Street Fair Performer; Student" },
  38: { bg: "Wanda is a female robot invented by Willy, the green genius. She knows she doesn’t look human, but then she can do things humans can’t do, like jump really high and land all squashed up. She even has powers that Willy doesn’t know she has. Wanda is grateful to Willy for putting her together, but she's ready to strike out on her own. She wants to find an apartment and start her acting career.", roles: "Mechanical Toy; Robot Cop; Dancer" },
  39: { bg: "Willy is a genius, no question about it. He doesn’t ever think about how strange he looks. He has time only to think about important things, like if white is not a color, then is black all the colors put together? He even thinks in his sleep. He doesn’t want to lose any brain-cycles. Unfortunately, all this thinking made his nose pointy and sharp.", roles: "Mad Scientist; Parking Valet; Native Student" },
  40: { bg: "Zack was born and raised in Madrid, Spain. No one knows his real age, but he’s gotta be at least 40. He comes from a family of outstanding matadors.", roles: "Phantom; Villain; Camouflaged Hunter" },
};
/** Talent-book session — remembers the last browsed page in localStorage and
 *  opens TalentBookView over the studio. */
class TalentBook {
  state: { page: number };
  /** Restore the last page — stale records may point at the removed TOC. */
  constructor() {
    let st = null;
    try { st = JSON.parse(localStorage.getItem('mmsbio')); } catch { /* bad record */ }
    this.state = st && st.page >= 1 ? st : { page: 1 }; // stale records may point at the removed TOC
  }
  /** Persist the session — quota failures are ignored. */
  saveState = () => { try { localStorage.setItem('mmsbio', JSON.stringify(this.state)); } catch { /* quota */ } };
  /** Open the book — at `pageIndex`, or the remembered page. */
  show = (pageIndex?) => modalSlot.open(new TalentBookView(pageIndex));
}
export const talentBook = new TalentBook();

/** The page collage image over the backdrop. */
class BioPage extends Element {
  constructor(pageIndex) { super(42, 60, 549, 359); this.pickable = false; this.pageIndex = pageIndex; }
  /** Paint this page's collage bitmap. */
  draw(ctx) {
    const image = textureCache.image(`biopg${this.pageIndex + 1}`, () => this.dirty());
    if (textureCache.isReady(image)) { ctx.imageSmoothingEnabled = false; ctx.drawImage(image, 0, 0, this.w, this.h); }
  }
}

/** The page's text column — matches the retail layout: the actor's name in
 *  large centered black caps, then bold black body text under purple section
 *  headers (the original's topic links were that purple). */
class BioText extends TextElement {
  constructor(page) { super('', 224, 62, 190, 345, { size: 11, align: 'left', bold: false }); this.page = page; }
  /** Paint the page's name + wrapped blurb column. */
  draw(ctx) {
    const actorIndex = TALENT_BOOK_ACTORS[this.page.pageIndex];
    if (actorIndex == null) return;
    const name = thumbnails.browserTemplates.actor[actorIndex]?.name || 'actor';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#181410';
    ctx.font = "bold 15px 'Comic Sans MS', 'Comic Neue', cursive, sans-serif";
    ctx.textAlign = 'center';
    ctx.fillText(name.toUpperCase(), 95, 0, 190);
    ctx.textAlign = 'left';
    // The retail page had an RTXT topic with a Background section and a Dream
    // Roles list — word-wrap both into the column under the purple headers.
    const bio = TALENT_BOOK_BIOS[this.page.pageIndex];
    if (bio) {
      let ly = 30;
      const wrap = (text) => {
        ctx.fillStyle = '#181410';
        ctx.font = "bold 12px 'Comic Sans MS', 'Comic Neue', cursive, sans-serif";
        let line = '';
        for (const w of text.split(' ')) {
          const cand = line ? `${line} ${w}` : w;
          if (ctx.measureText(cand).width > 188 && line) { ctx.fillText(line, 0, ly); line = w; ly += 15; }
          else line = cand;
        }
        if (line) { ctx.fillText(line, 0, ly); ly += 15; }
      };
      const head = (t) => {
        ly += 8;
        ctx.fillStyle = '#7e3485';
        ctx.font = "bold 12px 'Comic Sans MS', 'Comic Neue', cursive, sans-serif";
        ctx.fillText(t, 0, ly); ly += 18;
      };
      head('Background'); wrap(bio.bg);
      head('Dream Roles'); wrap(bio.roles);
    }
  }
}

/** The talent-book view — backdrop, page collage, ring panel, blurb text,
 *  nav arrows, and the cancel button. */
export class TalentBookView extends EaselView {
  constructor(pageIndex = talentBook.state.page) {
    super();
    this.openSound = 'tbkopen'; // the talent book has its own opening sound
    this.makeImage('biopage', 0, 0, 640, 480);
    this.page = new BioPage(pageIndex);
    this.add(this.page);
    this.makeImage('biopnl', 0, 0, 640, 480); // ring panel goes on top
    this.txt = new BioText(this.page);
    this.add(this.txt);
    this.pageText = new TextElement('', 299, 427, 40, 22, { size: 12, color: '#181410' }); // fits the gap between the nav arrows
    this.add(this.pageText);
    this.makeButton('bioback', 'biobackc', 229, 410, 69, 50, () => {
      if (this.page.pageIndex > 1) { uiSounds.play(Math.random() < 0.5 ? 'tbpageb1' : 'tbpageb2'); this.page.pageIndex--; this.render(); }
    });
    this.makeButton('biofwd', 'biofwdc', 339, 410, 69, 50, () => {
      if (this.page.pageIndex < TALENT_BOOK_PAGE_COUNT - 1) { uiSounds.play(Math.random() < 0.5 ? 'tbpagef1' : 'tbpagef2'); this.page.pageIndex++; this.render(); }
    });
    this.makeButton('biocan', 'biocanc', 511, 415, 48, 47, modalSlot.close).clickSound = 'cancel';
    this.render();
  }
  /** Repaint the current page — persists the position and refreshes the
   *  collage, text, and page number. */
  render() {
    talentBook.state.page = this.page.pageIndex; talentBook.saveState();
    const [px, py, pw, ph] = TALENT_PAGE_LAYOUT[this.page.pageIndex] ?? [42, 60, 549, 359];
    this.page.x = px; this.page.y = py; this.page.w = pw; this.page.h = ph;
    this.page.dirty(); this.txt.dirty();
    this.pageText.textContent = localizer.translate('ui.bioPage', { n: this.page.pageIndex, total: TALENT_BOOK_PAGE_COUNT - 1 });
  }
}

