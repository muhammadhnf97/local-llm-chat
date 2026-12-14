# Reliable Topic and Context Management

## Purpose

This document describes a practical approach to managing topic changes
and conversation continuity. The central principle is that prompts
should define behavior, while structured context and retrieval should
provide the information needed to behave reliably.

A model should not treat the entire conversation history as one
undifferentiated memory.

## 1. Separate context into layers

Use four conceptual layers:

  -----------------------------------------------------------------------
  Layer                   Contents                How to use it
  ----------------------- ----------------------- -----------------------
  Active task             Current objective,      Keep readily available
                          constraints, progress,  while the task is
                          unresolved questions    active

  Topic context           Decisions, facts, and   Retrieve when that
                          history relevant to one topic is active
                          subject or project      

  Long-term knowledge     Durable preferences,    Apply only when
                          recurring technical     relevant
                          context, stable project 
                          facts                   

  Historical context      Completed, paused, or   Retrieve on demand; do
                          older discussions       not inject by default
  -----------------------------------------------------------------------

The layers are conceptual. They do not imply that every AI product
exposes four separate storage systems.

## 2. Classify each incoming message

Before answering, identify the message's relationship to the current and
historical topics.

  -----------------------------------------------------------------------
  Classification          Meaning                 Context action
  ----------------------- ----------------------- -----------------------
  Continuation            The user is continuing  Retain the active task
                          the current task        context

  New question, same      The subject is          Retain relevant facts
  topic                   unchanged, but the      and update the active
                          question or objective   objective
                          has shifted             

  Explicit transition     The user has moved to   Stop carrying forward
                          another subject         irrelevant task details

  Return to an older      The user is resuming a  Retrieve that topic's
  topic                   previous discussion     history and latest
                                                  decisions

  Ambiguous reference     The message could refer Resolve from nearby
                          to multiple topics      context; ask one
                                                  focused question if
                                                  needed

  Contradiction or        The user changes a      Record the new explicit
  revision                previously stated       decision and preserve
                          decision or fact        the old one only as
                                                  history
  -----------------------------------------------------------------------

Classification should be lightweight. Do not turn every message into a
lengthy analysis or ask the user to label every topic.

## 3. Retrieve context instead of loading everything

When a message refers to an older project or discussion:

1.  Identify the likely topic or project.
2.  Search relevant conversation history or project records.
3.  Retrieve the most recent decisions and the details needed for the
    current task.
4.  Check whether retrieved information is still applicable.
5.  Answer using only relevant context.

For example, if the user says, "Let's continue the image annotation
project," retrieve its architecture, implementation status, constraints,
and latest decisions. Do not make the user repeat information already
available.

Retrieval is not infallible. Search may miss relevant material, and
summaries may omit technical details. For critical implementation work,
retrieve the original discussion, specification, or source artifact when
necessary.

## 4. Maintain a topic ledger

For ongoing work, keep a compact structured record. A ledger is an index
of topics and their latest known state, not a replacement for detailed
project documentation.

Example:

``` yaml
topics:
  - id: inquest
    status: ongoing
    domain: personal_project
    stack:
      - Go
    objective: >
      Identify and reclaim regenerable
      filesystem artifacts.
    latest_decisions:
      - Use staged filesystem scanning
      - Validate manifests
      - Support dry-run cleanup
    last_verified: 2026-12-14

  - id: dataset_tool
    status: ongoing
    domain: computer_vision
    stack:
      - FastAPI
      - React
      - SQLite
    objective: >
      Manage image deduplication,
      annotation, and dataset splitting.
    last_verified: 2026-12-14

  - id: resume
    status: active
    domain: career
    objective: >
      Improve professional experience
      descriptions and job applications.
    last_verified: 2026-12-14
```

Recommended fields:

-   `id`: Stable topic identifier.
-   `status`: Active, ongoing, paused, or completed.
-   `domain`: Broad subject area.
-   `objective`: Current purpose.
-   `latest_decisions`: Explicit decisions that affect future work.
-   `constraints`: Requirements that remain in force.
-   `last_verified`: When the record was last checked against the
    conversation or source material.
-   `references`: Links or identifiers for detailed source material,
    when available.

Do not copy every conversation message into the ledger. Keep it concise
and point to detailed records when needed.

## 5. Handle expiration and versioning

Context becomes stale. Give information an appropriate lifetime and
verification policy.

  -----------------------------------------------------------------------
  Information             Expected lifetime       Handling
  ----------------------- ----------------------- -----------------------
  Current editing task    Until completion or     Close or update when
                          replacement             the task changes

  Project architecture    Until explicitly        Version significant
                          changed                 revisions

  Technical preferences   Long-term, subject to   Apply when relevant
                          correction              

  Job application status  Until updated           Recheck before making
                                                  current claims

  Framework and           Until superseded        Verify against the
  dependency versions                             actual environment

  Old implementation      Historical              Preserve for
  decisions                                       traceability, but do
                                                  not treat as current
  -----------------------------------------------------------------------

Avoid silently overwriting important decisions. Record the new decision,
its date or source, and what it supersedes when that distinction
matters.

## 6. Resolve conflicting information

When context sources disagree, use a consistent precedence policy:

1.  The user's latest explicit correction or decision.
2.  Current task instructions and constraints.
3.  Verified project documentation or source artifacts.
4.  Recent conversation history.
5.  Older summaries and long-term memory.
6.  General assumptions or model knowledge.

This order is a default, not an absolute rule. For example, a current
source file may be stronger evidence of what code actually does than a
user's older description of the implementation.

When a conflict materially affects the answer:

-   Identify the conflicting facts.
-   Check dates and scope.
-   Prefer the most authoritative and current evidence.
-   Ask the user only if the conflict cannot be resolved safely.

Never turn an uncertain inference into a stored fact.

## 7. Distinguish topic continuity from task continuity

A topic can remain the same while the task changes.

Example:

-   Topic: Resume.
-   Task 1: Rewrite a project description.
-   Task 2: Compare job titles.
-   Task 3: Evaluate a job listing.

These tasks share some context, but their immediate objectives differ.

Likewise, a user can leave a topic and return later. The system should
retrieve the topic's latest state rather than assume that the last
active task is still underway.

## 8. Use prompts as policy, not storage

Prompts are useful for defining rules such as:

-   Classify topic transitions.
-   Retrieve relevant context when needed.
-   Respect the latest explicit corrections.
-   Avoid carrying unrelated details into new topics.
-   Disclose uncertainty and ask when ambiguity matters.

Prompts alone cannot guarantee correct retrieval, reliable state
tracking, or conflict resolution. Those capabilities require supporting
mechanisms such as structured records, search, source references, and
update policies.

A useful division of responsibility is:

  Component             Responsibility
  --------------------- ------------------------------------------------
  Prompt or policy      Defines how context should be handled
  Classifier            Estimates the message's topic and intent
  Retrieval             Finds relevant historical information
  Topic ledger          Tracks current topic state and references
  Reconciliation        Resolves stale or conflicting facts
  Response generation   Produces the answer using the selected context

In a product that does not expose these mechanisms, follow the same
principles as far as the available conversation history and retrieval
tools allow. Do not claim that an internal database or automated
classifier exists unless it actually does.

## 9. Recommended end-to-end workflow

``` text
Incoming message
      |
      v
Classify topic and intent
      |
      v
Is relevant context already available?
      |
   +--+--+
   |     |
  Yes    No
   |     |
   |   Retrieve relevant topic history
   |     |
   +--+--+
      |
      v
Reconcile dates, decisions, and constraints
      |
      v
Is important ambiguity unresolved?
      |
   +--+--+
   |     |
  No    Yes
   |     |
   |   Ask one focused question
   |     |
   +--+--+
      |
      v
Generate the response
      |
      v
Update task or topic records when useful
```

Update records only when something durable or operationally important
has changed. Do not create a memory entry for every message.

## 10. Quality checklist

Before responding to a context-dependent message:

-   [ ] Identify whether this is a continuation, transition, return, or
    ambiguous reference.
-   [ ] Keep only context relevant to the current objective.
-   [ ] Retrieve older context when the user refers to prior work.
-   [ ] Verify whether important facts or decisions are still current.
-   [ ] Prefer explicit corrections over older summaries.
-   [ ] Preserve significant historical decisions without treating them
    as current.
-   [ ] Avoid inventing missing context.
-   [ ] Ask only when unresolved ambiguity materially affects
    correctness.
-   [ ] Update durable topic records when useful.

## Operating principle

Reliable continuity is not achieved by remembering everything. It is
achieved by retrieving the right information, at the right time,
checking whether it is still valid, and keeping unrelated context out of
the answer.

**Prompts define the policy. Structured context tracks state. Retrieval
supplies relevant history. Reconciliation keeps it accurate.**
