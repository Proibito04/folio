import { shift } from './dates'
import type { Course, Ref, Skill, Source } from './types'

// Teaching notes written for the demo. Pages 27, 32 and the exercise mirror the
// examples in the plan. No original course files or exam results are bundled.
// Terminology checked against the NIST CSRC glossary (https://csrc.nist.gov/glossary/).
type Prompt = {
  questions: [string, string, string]
  hint: string
  key: string
  accept: RegExp[]
  missing?: string[]
  misconception: RegExp
  correction: string
}

type Topic = Record<Skill, Prompt> & {
  id: string
  title: string
  description: string
  chapter: string
  ref: Ref
  prerequisites?: string[]
  explanation: string
  brief: string
  example: string
}

const principles = 'Security principles'
const access = 'Identity and access'
const goals = 'Security goals'
const foundations = (page: number) => ({ sourceId: 'sample-foundations', page })
const notes = (page: number) => ({ sourceId: 'sample-notes', page })
const exercise = { sourceId: 'sample-exercise', page: 1 }

export const sampleTopics: Topic[] = [
  {
    id: 'sample-least',
    title: 'Least privilege',
    description: 'Limit access to the task and the time it takes.',
    chapter: principles,
    ref: foundations(27),
    brief: 'Grant only the rights needed for this task, and only while it lasts.',
    explanation:
      'Give each person only the access they need for their current task. Limit both what they can do and how long they can do it. Unused permissions leave room for mistakes and misuse.',
    example:
      'Mina checks one invoice this afternoon. She needs to read that invoice, so give her view-only access to it until the check is complete. Editing rights and access to other invoices would go beyond her task.',
    explain: {
      questions: [
        'Under least privilege, how much access should someone have, and for how long?',
        'A teammate needs temporary access. What two limits should you put on their permissions?',
        'Which limits on scope and duration define least privilege?',
      ],
      hint: 'Think about the actions the person needs to take and when the task ends.',
      key: 'Give only the permissions needed for the task and remove them when it ends.',
      accept: [
        /\b(minim\w*|least|bare|necessary|essential|just enough|strictly required|only .{0,55}(?:need\w*|requir\w*|permissions?|access|what|as much)|what (?:they |is )?(?:need\w*|require\w*)|scope|no more)\b/,
        /\b(duration|temporar\w*|long as|only while|expire\w*|time|revo[ck]\w*|remove\w*|until|finished|complete\w*|done|while|ends?|over|shortest|period|no longer|takes)\b/,
      ],
      missing: [
        'You mentioned timing. Which actions does this person actually need to perform?',
        'You limited the permissions. When should the person lose access so they cannot misuse it later?',
      ],
      misconception:
        /\b(permanent\w*|forever|unlimited|every permission|full access|all rights|admin rights|indefinitely|everything)\b/,
      correction:
        'Extra access can be misused even after a task is complete. Limit the actions first, then set the point at which access ends.',
    },
    apply: {
      questions: [
        'A contractor needs to read one report today. What permission would you grant and when should it end?',
        'A colleague needs to view one report before leaving today. Which rights would you give them, and for how long?',
        'Someone must read a report today. What rights and time limit apply?',
      ],
      hint: 'Would they need to edit anything? Consider what should happen at the end of the day.',
      key: 'Give read-only access to that report and revoke it when the task ends today.',
      accept: [
        /\b(read|view|viewing|reading|viewer|readonly)\b/,
        /\b(today|day|tonight|evening|24 ?h\w*|hours?|ends?|revo[ck]\w*|remove|done|complete\w*|finish\w*|while|leav\w*|as long as|as needed|temporar\w*|duration)\b/,
      ],
      missing: [
        'You considered the time limit. Which permission would let them see the report without changing it?',
        'Read access fits this task. When should it expire so the report is protected after the work ends?',
      ],
      misconception:
        /\b(edit\w*|writ\w*|admin\w*|all reports|full access|permanent\w*|forever|unlimited|next week|tomorrow|month\w*|year\w*|indefinitely)\b/,
      correction:
        'They only need to read one report. Editing or continued access would give them powers the task never requires.',
    },
  },
  {
    id: 'sample-depth',
    title: 'Defense in depth',
    description: 'Identify the safeguard that remains when one control fails.',
    chapter: principles,
    ref: foundations(32),
    brief: 'Independent layers let one safeguard keep working if another fails.',
    explanation:
      'Use several layers of protection for the same resource. When the layers work independently, one can still protect the resource if another fails.',
    example:
      'A badge opens the office door. A separate key opens the records cabinet. If someone props the door open, the locked cabinet still protects the files.',
    explain: {
      questions: [
        'Why should two layers of protection work independently?',
        'What benefit does a second independent safeguard provide if the first one fails?',
        'Why use independent safeguards?',
      ],
      hint: 'Imagine that one of the controls stops working. What should the other still do?',
      key: 'If one layer fails, another can still protect the resource.',
      accept: [
        /\b(other|another|remaining|second|still|continue\w*|backup|redundan\w*|single point)\b/,
        /\b(protect\w*|secure\w*|guard\w*|safe\w*|work\w*|block\w*|stop\w*|prevent\w*|hold\w*|resilien\w*|defen\w*|cover\w*|active|operational)\b/,
      ],
      misconception:
        /\b(both (?:should |must |will )?fail|always fail together|only one (?:layer|control) is enough)\b/,
      correction:
        'If the same fault disables both controls, the second offers little protection. The goal is for one layer to keep working.',
    },
    apply: {
      questions: [
        'The building entrance is open, but the records room has its own lock. Which safeguard still protects the files?',
        'A badge reader at the entrance fails open. A separate key is needed for the records room. What still stands between a visitor and the files?',
        'The entrance fails open. What still protects a locked records room?',
      ],
      hint: 'Which barrier uses a different way to control entry?',
      key: 'The separate lock on the records room still limits access to the files.',
      accept: [/\b(lock\w*|key|second (?:door|control|layer)|records room door)\b/],
      misconception: /^(?:the )?(?:badge(?: reader)?|entrance|first (?:door|control|layer)|nothing|none)$/,
      correction:
        'The entrance no longer checks visitors. Follow the path to the records and find the barrier that still requires a key.',
    },
  },
  {
    id: 'sample-firewall',
    title: 'Firewall rules',
    description: 'Distinguish a destination server from its permitted service.',
    chapter: principles,
    ref: notes(1),
    prerequisites: ['sample-least'],
    brief: 'Specify both the server and the service to keep unrelated services out of reach.',
    explanation:
      'A server can host several services. A firewall policy can restrict who may communicate, which server they may reach and which service they may use. A server name alone leaves the service unspecified.',
    example:
      'A library kiosk may search the catalog on Library, which also runs a staff portal. Allowing the kiosk to reach every service on Library would include that portal. The rule must specify the catalog.',
    explain: {
      questions: [
        'A may use only App on S2. Restate the allowed access in your own words, including the service and server.',
        'S2 hosts App and Mail. The policy grants A access to App alone. Describe the exact limit on A’s access.',
        'A may use App alone on S2. Describe the permitted traffic.',
      ],
      hint: 'Name both the destination and the one service A can reach.',
      key: 'A can reach only the App service on S2.',
      accept: [
        /\bapp\b/,
        /\bs ?2\b/,
        /\b(only|sole\w*|alone|just|exclusive\w*|restricted|limited|nothing else|no other|no more|except|block\w*|deny|cannot|can t|not)\b/,
      ],
      misconception: /\b(every|any|all|both|including mail|app and mail)\b/,
      correction:
        'A server may host more than one service. Limiting A to S2 alone could expose Mail too. Specify the single allowed service.',
    },
    apply: {
      questions: [
        'A can reach App and Mail on S2, but the policy allows only App. Which service should lose access from A?',
        'A colleague adds Mail alongside App on S2. If only App is authorized for A, which new permission must be removed?',
        'A needs App only. Which service must go, App or Mail?',
      ],
      hint: 'Compare the two service names with the single allowed one.',
      key: 'Remove A’s access to Mail on S2.',
      accept: [/\b(e ?mail|mail)\b/],
      misconception:
        /^(?:the )?(?:app|s2|both|none)(?: service)?$|\b(keep|allow|retain|permit) (?:access to )?mail\b|\b(remove|block|deny) (?:access to )?app\b/,
      correction: 'Keep App available to A. The second service is the one outside the requirement.',
    },
  },
  {
    id: 'sample-rules',
    title: 'Rule equivalence',
    description: 'Check whether a shorter rule set preserves a policy.',
    chapter: principles,
    ref: notes(2),
    prerequisites: ['sample-firewall'],
    brief: 'Two policies are equivalent if they permit the same traffic.',
    explanation:
      'Two sets of rules are equivalent when they permit exactly the same traffic. Before comparing their length, check whether a proposed change adds access or removes access that people need.',
    example:
      'Combining two catalog rules saves a line. If the combined rule also opens the staff portal to the kiosk, the change breaks the policy. Keep the original until a shorter version grants exactly the same access.',
    explain: {
      questions: [
        'What must two sets of rules allow before you can choose between them by length?',
        'How do you decide if two firewall policies are equivalent, even when one has fewer lines?',
        'What makes two rule sets equivalent?',
      ],
      hint: 'Compare the traffic each policy lets through.',
      key: 'Both sets must allow exactly the same traffic.',
      accept: [
        /\b(same|identical|equal|equivalent|unchanged|exact\w*|no (?:more|less|extra))\b/,
        /\b(traffic|access|services?|connections?|permissions?|allow\w*|permi\w*|communication\w*|polic\w*|flows?)\b/,
      ],
      misconception: /\b(same (?:number|length|size)|fewer rules (?:is|are) always)\b/,
      correction:
        'Rule count measures length. To check equivalence, compare the set of connections each policy permits.',
    },
    apply: {
      questions: [
        'A may use only App on S2. A colleague merges two rules and A can now use a second service. Is the shorter solution better? Explain.',
        'A shorter policy gives A access to Mail as well as App on S2. Only App is authorized. Would you keep the change? Why?',
        'Is merging rules worth allowing an extra service? Why?',
      ],
      hint: 'Look for traffic A can now send that the policy never authorized.',
      key: 'No. The merged rule permits an extra service, so it breaks the policy.',
      accept: [
        /\b(no|reject\w*|worse|break\w*|violat\w*|wrong|bad|incorrect|shouldn t|wouldn t|not|cannot|isn t|unauthori[sz]ed|excessive|overly|too (?:much|broad))\b/,
        /\b(extra|second|additional|another|more|other|mail|unauthori[sz]ed|beyond|broader|too much|excess|too broad|both|wider)\b/,
      ],
      misconception: /^(?:yes|sure|keep it|shorter is better)\b/,
      correction:
        'A shorter policy still needs to enforce the original requirement. Here it grants access beyond App. Which extra traffic would you remove?',
    },
  },
  {
    id: 'sample-identity',
    title: 'Authentication and authorization',
    description: 'Distinguish identity checks from permission checks.',
    chapter: access,
    ref: notes(3),
    brief: 'Authentication checks identity. Authorization checks permissions.',
    explanation:
      'Authentication verifies who is making a request. Authorization decides whether that person may take the requested action. A successful sign-in answers only the first question.',
    example:
      'An editor signs in and opens a draft. The system recognizes the editor, then checks whether the editor may publish it. The editor can read the draft but needs approval to publish.',
    explain: {
      questions: [
        'Which check establishes who someone is?',
        'What process verifies a claimed identity?',
        'What verifies a user’s identity?',
      ],
      hint: 'Think of what happens when someone signs in.',
      key: 'Authentication verifies identity.',
      accept: [/\b(authenticat\w*|sign in|login|log in|identity verification)\b/],
      misconception: /\bauthori[sz]\w*\b/,
      correction: 'Authorization determines permissions. The earlier identity check is authentication.',
    },
    apply: {
      questions: [
        'A student signs in but cannot change a grade. Which check refused the edit?',
        'A signed-in teacher can read a document but cannot delete it. Which check restricted deletion?',
        'A signed-in user cannot edit. Which check refused access?',
      ],
      hint: 'The system already recognizes this person. What does it still need to decide?',
      key: 'Authorization checks whether the user may make the requested change.',
      accept: [/\b(authori[sz]\w*|permissions?|access control|privileges?)\b/],
      misconception: /\b(authenticat\w*|login|sign in)\b/,
      correction:
        'Sign-in already succeeded. The action was refused at the permission check, called authorization.',
    },
  },
  {
    id: 'sample-mfa',
    title: 'Multi-factor authentication',
    description: 'Recognize distinct authentication factors.',
    chapter: access,
    ref: notes(4),
    prerequisites: ['sample-identity'],
    brief: 'Multi-factor authentication requires different factor types, such as knowledge and possession.',
    explanation:
      'An authentication factor can be something you know, something you have or something you are. Multi-factor authentication combines at least two different types of evidence.',
    example:
      'A PIN is something you know. A hardware key is something you have. Requiring both gives two distinct factors. A second PIN would still test knowledge.',
    explain: {
      questions: [
        'Which type of factor is a password?',
        'Which type of authentication factor is a memorized PIN?',
        'Which factor type covers a PIN?',
      ],
      hint: 'Is it something you know, something you have or something you are?',
      key: 'A memorized secret is a knowledge factor.',
      accept: [/\b(know\w*|memor\w*|secret)\b/],
      misconception: /\b(possession|biometric\w*|inherence|something you (?:have|are))\b/,
      correction: 'A password or PIN can be memorized. That places it in the knowledge category.',
    },
    apply: {
      questions: [
        'A sign-in requires a password and a PIN. How many different factor types does that use?',
        'Two different memorized passwords are required. How many distinct types of factor are present?',
        'How many factor types do two passwords use?',
      ],
      hint: 'Count categories of evidence, even when there are two prompts.',
      key: 'One type. Both prompts test knowledge.',
      accept: [/\b(1|one|same (?:type|factor|category)|only knowledge)\b/],
      misconception: /^(?:there are )?(?:2|two|three|3)\b/,
      correction: 'Count the kinds of evidence. A password and a PIN are two secrets from the same category.',
    },
  },
  {
    id: 'sample-role',
    title: 'Role-based access',
    description: 'Assign and remove permissions through job roles.',
    chapter: access,
    ref: notes(5),
    prerequisites: ['sample-identity'],
    brief: 'Assign permissions through job roles and remove roles when duties change.',
    explanation:
      'A role groups the permissions needed for a job. Assigning the role gives a person those permissions. When a job changes, remove obsolete roles to avoid accumulating access.',
    example:
      'The reviewer role allows comments on drafts. When Ava joins the review team, assigning that role gives her the same commenting rights as the other reviewers.',
    explain: {
      questions: [
        'What does a role group together for people doing the same job?',
        'What does a person receive when assigned a role?',
        'What is grouped by a job role?',
      ],
      hint: 'Think about which actions a job requires.',
      key: 'A role groups permissions for a job.',
      accept: [
        /\b(permissions?|privileges?|rights?|access|capabilities|allowed actions?|authori[sz]ations?)\b/,
      ],
      misconception: /\b(passwords?|credentials?|identit\w*)\b/,
      correction:
        'Each person keeps their own identity. The role groups permissions associated with the work.',
    },
    apply: {
      questions: [
        'A reviewer moves to a different job and no longer reviews drafts. What should happen to the reviewer role on their account?',
        'Someone leaves the review team. What change to their account prevents old review rights from accumulating?',
        'A person stops reviewing. What happens to their reviewer role?',
      ],
      hint: 'Focus on the role that is no longer needed.',
      key: 'Remove the reviewer role from that account.',
      accept: [
        /\b(remov\w*|delet\w*|revo[ck]\w*|unassign\w*|disable\w*|withdraw\w*|drop\w*|strip\w*|take away|lose\w*)\b/,
      ],
      misconception: /\b(keep|retain|leave it|unchanged|delete (?:the|their) account)\b/,
      correction:
        'Keeping the old role leaves permissions outside the new job. Revoke the reviewer role on this account.',
    },
  },
  {
    id: 'sample-separation',
    title: 'Separation of duties',
    description: 'Split a sensitive task between independent people.',
    chapter: access,
    ref: notes(6),
    brief: 'Separate requests and approvals so one person cannot control both.',
    explanation:
      'Separate conflicting duties so one person cannot complete a sensitive action alone. An independent check makes errors or misuse easier to catch.',
    example:
      'Luca prepares an invoice. Priya checks it and approves payment. Luca cannot approve his own invoice, even if he also handles approval for other teams.',
    explain: {
      questions: [
        'At minimum, how many people are needed to separate a request from its approval?',
        'How many different people are needed for a request and an independent approval, at minimum?',
        'How many people must a request and its approval involve at minimum?',
      ],
      hint: 'The approver must be someone other than the requester.',
      key: 'Two people are needed so the check is independent.',
      accept: [/\b(2|two|a pair)\b/],
      misconception: /^(?:only |just )?(1|one|3|three|the same person)\b/,
      correction:
        'One person acting in two roles can still approve their own request. A second person provides the independent check.',
    },
    apply: {
      questions: [
        'June submits a payment. Both June and Leo can approve payments. Who should approve this one?',
        'June prepares a refund. Which approver preserves separation of duties, June or Leo?',
        'June requests payment. Should June or Leo approve?',
      ],
      hint: 'The person who prepared this request cannot be its approver.',
      key: 'Leo should approve it because June submitted it.',
      accept: [/\bleo\b/],
      misconception: /^(june|both|either)\b/,
      correction: 'June prepared this request. Asking Leo to review it keeps approval independent.',
    },
  },
  {
    id: 'sample-confidentiality',
    title: 'Confidentiality',
    description: 'Recognize disclosure to an unintended reader.',
    chapter: goals,
    ref: notes(7),
    brief: 'Limit who can see information to prevent unauthorized disclosure.',
    explanation:
      'Confidentiality restricts who can learn information. An unintended reader can cause a loss of confidentiality even when the information stays intact and available.',
    example:
      'A results list goes to the whole class instead of each student receiving their own mark. The marks are accurate, but students can now read each other’s results.',
    explain: {
      questions: [
        'Which action most directly affects confidentiality, unauthorized reading or a service outage?',
        'Is confidentiality primarily about who reads a record or how quickly it loads?',
        'Does confidentiality concern who reads a file or how fast it loads?',
      ],
      hint: 'Think about what someone can learn from the record.',
      key: 'Unauthorized reading discloses information to the wrong person.',
      accept: [/\b(read\w*|see\w*|view\w*|access|disclos\w*|who|privacy)\b/],
      misconception: /\b(outage|downtime|quickly|speed)\b/,
      correction: 'An outage affects availability. Confidentiality limits who can see the information.',
    },
    apply: {
      questions: [
        'A private list is accidentally made public. Should you restrict its audience or increase server capacity?',
        'A class can see another class’s private grades. Would you narrow access or add more servers?',
        'A private record went public. What should happen to its audience?',
      ],
      hint: 'Which change would limit who can see the information?',
      key: 'Restrict access to the intended audience.',
      accept: [
        /\b(restrict\w*|narrow\w*|limit\w*|privat\w*|permission\w*|remov\w*|revo[ck]\w*|reduce\w*|access control)\b/,
      ],
      misconception: /\b(capacity|servers?|faster)\b/,
      correction:
        'Capacity affects how many people can use the service. Fix the list’s audience so only intended readers can see it.',
    },
  },
  {
    id: 'sample-integrity',
    title: 'Data integrity',
    description: 'Identify an unauthorized change to a record.',
    chapter: goals,
    ref: notes(8),
    brief: 'Preserve integrity by preventing improper changes or destruction.',
    explanation:
      'Integrity protects information against improper changes or destruction. A record can remain private and available while an unauthorized edit makes it unreliable.',
    example:
      'A file shows an order for 60 notebooks. The approved order was for 6. Comparing the file with the approved record reveals the change.',
    explain: {
      questions: [
        'What kind of action threatens integrity, reading a record or changing it without approval?',
        'What threatens a record’s integrity more directly, an unauthorized edit or a slow page?',
        'What harms integrity, an unapproved edit or slow access?',
      ],
      hint: 'Think about the accuracy of the content.',
      key: 'An unauthorized change compromises integrity.',
      accept: [/\b(chang\w*|edit\w*|alter\w*|modif\w*|tamper\w*|delet\w*|destr\w*)\b/],
      misconception: /\b(read\w*|slow\w*|delay)\b/,
      correction:
        'A record can remain available and private while someone changes its contents. Integrity concerns those changes.',
    },
    apply: {
      questions: [
        'An approved order lists 12 pens. The stored order lists 21. What value should the record show?',
        'An approved invoice lists 12 hours. The saved version lists 13. Which number should appear after correction?',
        'An approved 12 became 17. Which value should be restored?',
      ],
      hint: 'Use the approved version as your reference.',
      key: 'The approved record gives 12.',
      accept: [/\b(12|twelve)\b/],
      misconception: /\b(13|thirteen|17|seventeen|21|twenty one)\b/,
      correction:
        'The stored value differs from the approved version. Use the approved value to restore the record.',
    },
  },
  {
    id: 'sample-availability',
    title: 'Availability',
    description: 'Check whether people can use a service when they need it.',
    chapter: goals,
    ref: notes(9),
    brief: 'Authorized users should be able to use a service when needed.',
    explanation:
      'Availability means people with permission can use a service when they need it. Downtime can disrupt their work even if all the data remains private and accurate.',
    example:
      'Registration goes offline for the final hour of enrollment. Records are intact, but students cannot submit their choices. A standby service could keep registration open.',
    explain: {
      questions: [
        'What does an outage prevent authorized users from doing?',
        'During downtime, what do authorized users lose even if every record stays accurate?',
        'What do users lose when a site goes offline?',
      ],
      hint: 'Think of someone trying to submit a form before a deadline.',
      key: 'Users lose timely access to the service.',
      accept: [
        /\b(access\w*|us(?:e|ing)\w*|reach\w*|connect\w*|submit\w*|retriev\w*|availab\w*|open\w*|log\w* in)\b/,
      ],
      misconception: /^(privacy|integrity|confidentiality|accuracy)$/,
      correction:
        'The data can stay accurate and private. The outage stops people from using the service on time.',
    },
    apply: {
      questions: [
        'A registration service is offline. Would a working standby service or a new privacy notice restore access?',
        'The enrollment site has failed during registration. Should the team switch to a working backup or rewrite the privacy notice?',
        'Which restores service, a working backup or a privacy notice?',
      ],
      hint: 'Choose the action that lets students enroll right now.',
      key: 'Switch to a working standby service so users can enroll.',
      accept: [/\b(standby|backup|back up|failover|spare|alternate|replacement)\b/],
      misconception: /\b(privacy|notice)\b/,
      correction:
        'A notice leaves the site offline. A working standby service lets authorized users continue enrolling.',
    },
  },
  {
    id: 'sample-accountability',
    title: 'Accountability',
    description: 'Trace an action to the person responsible.',
    chapter: goals,
    ref: notes(10),
    brief: 'Record the actor, action and time so people can trace each change.',
    explanation:
      'Accountability depends on being able to trace an action to its actor. A record of the action, its time and a unique user identity helps establish who did what.',
    example:
      'A lab record says “shared account edited booking at 10:15.” The time is clear, but six people use that account. Recording an individual account would identify the editor more precisely.',
    explain: {
      questions: [
        'A record shows what changed and when. Which detail is still needed for accountability?',
        'A log lists the action and time. What else should it record to identify the person responsible?',
        'A log shows what and when. What is missing?',
      ],
      hint: 'Which question remains unanswered after “what” and “when”?',
      key: 'Record who acted, using a unique user identity.',
      accept: [/\b(who|whom|user\w*|actor|identit\w*|identifier|account|person|name|id)\b/],
      misconception: /^(time|when|date|what|timestamp|action)$/,
      correction: 'The event and time are already present. The missing detail is who performed the action.',
    },
    apply: {
      questions: [
        'A team shares one account. What kind of accounts would make edits easier to trace to a person?',
        'A shared login hides who updated a booking. What would you give each staff member instead?',
        'How should accounts differ so each edit has a clear author?',
      ],
      hint: 'The recorded account needs to point to a single team member.',
      key: 'Give each person a unique individual account.',
      accept: [
        /\b(individual\w*|distinct|unique|personal\w*|separate|own|per user|named|dedicated|one per|different)\b/,
      ],
      misconception: /\b(shared|team account|group account)\b/,
      correction:
        'A shared account identifies the team. An individual account makes an edit traceable to one member.',
    },
  },
]

const exerciseText =
  'A may communicate only with App on S2. A shorter rule set also permits a second service on S2. Assess the change and explain your decision. (8 points)'

function sampleNotes(id: string, name: string): Source {
  const pages = sampleTopics
    .filter((topic) => topic.ref.sourceId === id)
    .map((topic) => ({
      number: topic.ref.page,
      text: [topic.title, topic.explanation, topic.example].join('\n\n'),
    }))
  return { id, name, kind: 'notes', fingerprint: id, pages, sample: true, questions: [] }
}

export function sampleCourse(today: string): Course {
  const objectiveIds = ['sample-firewall', 'sample-rules']
  return {
    name: 'Network Security',
    examDate: shift(today, 24),
    minutes: 15,
    format: 'Written exam',
    attempts: [],
    objectives: sampleTopics.map(({ id, title, chapter, ref, description, prerequisites }) => ({
      id,
      title,
      chapter,
      description,
      minutes: 5,
      refs: objectiveIds.includes(id) ? [{ ...ref }, { ...exercise }] : [{ ...ref }],
      prerequisites: [...(prerequisites ?? [])],
      sample: true,
      bothSkills: true,
    })),
    sources: [
      sampleNotes('sample-foundations', 'Fundamentals · Sample slides'),
      sampleNotes('sample-notes', 'Network Security · Sample notes'),
      {
        id: exercise.sourceId,
        name: 'Firewall exercise · Sample',
        kind: 'practice',
        pages: [{ number: exercise.page, text: exerciseText }],
        questions: [
          {
            page: exercise.page,
            text: exerciseText,
            topic: 'Firewall rules',
            task: 'Apply',
            points: 8,
            objectiveIds,
          },
        ],
        sample: true,
        fingerprint: exercise.sourceId,
      },
    ],
  }
}

// Only the initial demo notebook contains example history.
export function demoCourse(today: string): Course {
  const course = sampleCourse(today)
  function example(objectiveId: string, daysAgo: number, skill: Skill, answer: string) {
    const prompt = sampleTopics.find((topic) => topic.id === objectiveId)![skill]
    const day = shift(today, -daysAgo)
    course.attempts.push({
      id: 'demo-' + objectiveId + '-' + day,
      sessionId: 'demo-' + day,
      objectiveId,
      day,
      skill,
      answer,
      question: prompt.questions[skill === 'apply' ? 1 : 0],
      result: 'correct',
      feedback: prompt.key,
      assisted: false,
      seconds: 300,
      variation: skill === 'apply',
    })
  }
  example(
    'sample-confidentiality',
    3,
    'explain',
    'Unauthorized reading exposes information to the wrong people.',
  )
  example('sample-availability', 3, 'explain', 'They lose access to the service when they need it.')
  example(
    'sample-least',
    1,
    'explain',
    'Only the minimum permissions for the task, revoked when the work is done.',
  )
  example('sample-confidentiality', 1, 'apply', 'Narrow access to the class whose grades these are.')
  example('sample-availability', 1, 'apply', 'Switch to a working backup so students can finish registering.')
  return course
}
