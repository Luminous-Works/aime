// Letter templates: the shapes of letter people write over and over, with the
// words that change left as [brackets]. The console offers them in the compose
// box (fill the brackets, then edit freely); nothing here sends anything.
//
// Each template: { id, name, use, body }. `body` is plain text with [fields].

export const TEMPLATES = [
  {
    id: "follow-up",
    name: "Follow-up",
    use: "For the letter you sent and heard nothing back on. Short, specific, easy to answer.",
    body: `Subject: Following up: [what it was about]

Hi [name],

I wrote to you on [date] about [what it was about]. I know the week gets away from all of us, so I wanted to put it back at the top of your list.

[The one thing you need from them.]

If it is easier to talk it through, I am free [times]. Otherwise a line or two back is plenty.

Thank you,
[your name]`,
  },
  {
    id: "thank-you",
    name: "Thank you",
    use: "After someone helped, met with you, or sent something across.",
    body: `Subject: Thank you for [what they did]

Hi [name],

Thank you for [what they did]. [The specific part that helped most.]

[What happens next, if anything, or a warm close.]

With appreciation,
[your name]`,
  },
  {
    id: "intro",
    name: "Introduction",
    use: "A first letter to someone you have not met: who you are, why them, one ask.",
    body: `Subject: [Who you are] on [the subject]

Hello [name],

I am [your name], [what you do, in one line]. I am writing because [why this person, specifically].

[The one ask, or the one thing you want them to know.]

I would be glad to [a concrete next step: a call, a short note back, something you can send].

Best,
[your name]

[your email] · [your website]`,
  },
  {
    id: "meeting",
    name: "Meeting request",
    use: "To book time: the reason, two or three options, and how long.",
    body: `Subject: [30 minutes] about [topic]

Hi [name],

I would like to meet about [topic] - I think [the one-sentence reason it needs a conversation].

Would [option 1], [option 2] or [option 3] work? [30] minutes should do it, and I can send a calendar note for whichever you pick.

[Where: in person at ..., or a call.]

Thanks,
[your name]`,
  },
  {
    id: "decline",
    name: "A polite no",
    use: "Saying no without burning the bridge.",
    body: `Subject: Re: [what they asked about]

Hi [name],

Thank you for thinking of me on [what they asked about]. I am going to have to say no for now: [an honest, short reason, or no reason at all].

[One door left open: a name who might help, a better time, what you would say yes to.]

I appreciate you writing.

[your name]`,
  },
  {
    id: "invoice",
    name: "Invoice chase",
    use: "The payment that is late. Firm, plain, no apology.",
    body: `Subject: Invoice [number] from [date]

Hello [name],

Invoice [number] for [amount], sent on [date] for [what it was for], is still unpaid. I have attached it again for convenience.

Could you tell me when payment will go out, or who I should be asking instead? It is due by [terms] as agreed.

Thank you,
[your name]
[your business]`,
  },
  {
    id: "apology",
    name: "Apology",
    use: "You got something wrong. Own it, say what happens next, no excuses.",
    body: `Subject: About [what went wrong]

Hi [name],

I am sorry about [what went wrong]. [What actually happened, in one or two plain lines.]

[What you are doing about it, and by when.]

If there is anything else you need from me, please say so.

[your name]`,
  },
  {
    id: "job-application",
    name: "Job application",
    use: "A cold letter for a role: the match first, one proof, a clear close.",
    body: `Subject: [Role title]: [your name]

Dear [name],

I am applying for [role title]. [The single strongest reason you match, in one sentence, with a number or a result if you have one.]

[One short paragraph of proof: what you built, shipped or ran, and what it changed.]

I would welcome the chance to talk about [something specific about the role or company].

Sincerely,
[your name]
[phone] · [email] · [portfolio]`,
  },
];

// One template by id, or null.
export function template(id) {
  return TEMPLATES.find((t) => t.id === String(id || "")) || null;
}
