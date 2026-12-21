# Notes in Home Assistant

These examples use the Notes REST API ([full reference](API.md)) with Home Assistant's built-in `rest`, `rest_command`, `script` and `webhook` features. No custom integration is needed.

## 1. Make a token

1. In Notes, open **Settings → API → New token**.
2. Name it **Home Assistant** and tick **Read notes** and **Create and change notes**.
3. Copy the token. It's shown only once.

## 2. Add it to `secrets.yaml`

```yaml
# secrets.yaml
notes_auth: "Bearer nts_xxxxxxxx_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"
```

The API address is `https://europe-west2-notes-16f97.cloudfunctions.net/api/v1`. Restart Home Assistant (or reload YAML) after changing `configuration.yaml`.

## A sensor for your pinned notes

Shows how many notes are pinned, with their titles and snippets as attributes, refreshed every 5 minutes.

```yaml
rest:
  - resource: https://europe-west2-notes-16f97.cloudfunctions.net/api/v1/notes?pinned=true&limit=20
    headers:
      Authorization: !secret notes_auth
    scan_interval: 300
    sensor:
      - name: "Pinned notes"
        unique_id: notes_pinned
        value_template: "{{ value_json.total }}"
        json_attributes:
          - data
```

Show them on a dashboard with a Markdown card:

```yaml
type: markdown
title: Pinned notes
content: >
  {% for n in state_attr('sensor.pinned_notes', 'data') or [] %}
  **{{ n.title or 'Untitled' }}**
  {{ n.snippet }}

  {% endfor %}
```

## A sensor for the shopping list

```yaml
rest:
  - resource: https://europe-west2-notes-16f97.cloudfunctions.net/api/v1/notes?label=shopping&type=checklist&fields=full&limit=1
    headers:
      Authorization: !secret notes_auth
    scan_interval: 600
    sensor:
      - name: "Shopping list left"
        unique_id: notes_shopping_left
        value_template: "{{ value_json.data[0].items | rejectattr('done') | list | count if value_json.data else 0 }}"
        json_attributes_path: "$.data[0]"
        json_attributes:
          - id
          - title
          - items
```

## Commands: create, add to a list, tick off, search

```yaml
# configuration.yaml
rest_command:
  notes_create:
    url: https://europe-west2-notes-16f97.cloudfunctions.net/api/v1/notes
    method: POST
    headers:
      Authorization: !secret notes_auth
      Idempotency-Key: "{{ key | default(now().isoformat()) }}"
    content_type: application/json
    payload: >
      {{ {"title": title, "content": content | default(''), "labels": labels | default([]), "pinned": pinned | default(false)} | to_json }}

  notes_add_item:
    url: "https://europe-west2-notes-16f97.cloudfunctions.net/api/v1/notes/{{ note_id }}/items"
    method: POST
    headers:
      Authorization: !secret notes_auth
    content_type: application/json
    payload: '{{ {"text": text} | to_json }}'

  notes_tick_item:
    url: "https://europe-west2-notes-16f97.cloudfunctions.net/api/v1/notes/{{ note_id }}/items/{{ item_id }}"
    method: PATCH
    headers:
      Authorization: !secret notes_auth
    content_type: application/json
    payload: '{"done": true}'

  notes_search:
    url: "https://europe-west2-notes-16f97.cloudfunctions.net/api/v1/notes?q={{ query | urlencode }}&limit=5"
    method: GET
    headers:
      Authorization: !secret notes_auth

  notes_context:
    url: "https://europe-west2-notes-16f97.cloudfunctions.net/api/v1/context?q={{ query | default('') | urlencode }}&maxChars={{ max_chars | default(6000) }}"
    method: GET
    headers:
      Authorization: !secret notes_auth
```

Try one from **Developer tools → Actions**:

```yaml
action: rest_command.notes_create
data:
  title: "Hello from Home Assistant"
  content: "It works"
  labels: ["home"]
```

## Automation: write a note when something happens

Leaves a note when the washing machine finishes, and pins it:

```yaml
automation:
  - alias: "Note when the washing is done"
    triggers:
      - trigger: state
        entity_id: sensor.washing_machine_status
        to: "finished"
    actions:
      - action: rest_command.notes_create
        data:
          title: "Washing is done"
          content: "Finished at {{ now().strftime('%H:%M') }}. Hang it out!"
          labels: ["home"]
          pinned: true
          key: "washing-{{ now().strftime('%Y-%m-%d-%H') }}"
```

The `key` becomes the `Idempotency-Key`, so if Home Assistant retries the request you still get one note.

Add to the shopping list with a voice command or button (use the note id from the shopping sensor above):

```yaml
script:
  add_to_shopping:
    alias: "Add to shopping list"
    fields:
      item:
        description: What to add
        example: Milk
        selector:
          text:
    sequence:
      - action: rest_command.notes_add_item
        data:
          note_id: "{{ state_attr('sensor.shopping_list_left', 'id') }}"
          text: "{{ item }}"
```

## Automation: react when a note changes (webhook)

1. Make an automation with a webhook trigger. Home Assistant gives you a URL like `https://<your-home-assistant>/api/webhook/notes-changed-8f2c…`. It must be reachable over https from the internet (for example through Home Assistant Cloud).
2. In Notes, open **Settings → API → Add webhook** and paste that URL.
3. Press **Test** in Notes to check it arrives.

```yaml
automation:
  - alias: "Announce shopping list changes"
    triggers:
      - trigger: webhook
        webhook_id: notes-changed-8f2c1b7e
        allowed_methods: [POST]
        local_only: false
    conditions:
      - condition: template
        value_template: "{{ trigger.json.event == 'note.updated' and 'shopping' in trigger.json.note.labels }}"
    actions:
      - action: notify.mobile_app_phone
        data:
          title: "Shopping list updated"
          message: >
            {{ trigger.json.note.items | rejectattr('done') | map(attribute='text') | join(', ') or 'All done!' }}
```

Use a long random `webhook_id`: anyone who knows it can trigger the automation. To be stricter, check `X-Notes-Signature` in a small script before acting.

## Notes that include other notes

A note can show other notes inside it. Home Assistant doesn't see that by default: `content` has a `![Title](note:ID)` reference where the other note sits. Ask for it resolved with `expand=includes`, and use `etag` (or `effectiveUpdatedAt`) to notice when anything the note shows has changed, because the note's own `updatedAt` and `rev` don't move when an included note is edited.

```yaml
rest:
  - resource: https://europe-west2-notes-16f97.cloudfunctions.net/api/v1/notes/YOUR_NOTE_ID?expand=includes&format=text
    headers:
      Authorization: !secret notes_auth
    scan_interval: 300
    sensor:
      - name: "House jobs"
        unique_id: notes_house_jobs
        value_template: "{{ value_json.data.etag }}"   # changes when the note or anything in it changes
        json_attributes_path: "$.data"
        json_attributes:
          - title
          - asText            # the note with included notes written out
          - effectiveUpdatedAt
          - includes
          - includedBy
```

Find the id with **Note settings › Copy note ID**, or search: `GET /notes?q=house&fields=summary` and read `data[].id`.

To see which notes a note appears in (for example everything that shows the boiler note), read `includedBy`:

```bash
curl -s "$NOTES/notes/$BOILER" -H "Authorization: Bearer $TOKEN" | jq '.data.includedBy'
```

**React when something inside a note changes.** With a webhook set up (see above), editing an included note also sends an update for every note that includes it, with `reason: "included_note_changed"`. The payload says which note changed (`changedNoteId`) and the route (`path`). Fetch the master to get the new text:

```yaml
automation:
  - alias: "House jobs changed (even through an included note)"
    triggers:
      - trigger: webhook
        webhook_id: notes-changed-8f2c1b7e
        allowed_methods: [POST]
        local_only: false
    conditions:
      - condition: template
        value_template: "{{ trigger.json.note.id == 'YOUR_NOTE_ID' }}"
    actions:
      - action: homeassistant.update_entity     # refresh the sensor above straight away
        target:
          entity_id: sensor.house_jobs
      - action: notify.mobile_app_phone
        data:
          title: "House jobs changed"
          message: >
            {% if trigger.json.reason == 'included_note_changed' %}
            A note inside it changed.
            {% else %}
            The note itself changed.
            {% endif %}
```

Only notes you can read are resolved. A locked or encrypted note, a bank card, a deleted note or one that isn't shared with you shows as a short placeholder line, never its text.

## Let an AI assistant read your notes

The `/context` endpoint returns your matching notes as one block of Markdown, sized for a language model's prompt. Encrypted notes are never included, and locked notes only if you ask for them.

### As a tool your Assist agent can call

Scripts with a description and fields can be exposed to Assist as tools (Settings → Voice assistants → Expose). The agent decides when to call it and what to search for:

```yaml
script:
  search_my_notes:
    alias: "Search my notes"
    description: >
      Looks up the household's notes (shopping lists, plans, reminders, recipes, to-dos).
      Use it whenever the user asks about something they may have written down.
      Returns the matching notes as Markdown.
    fields:
      query:
        description: Words to search for. Leave empty for the most recent and pinned notes.
        example: shopping
        selector:
          text:
    sequence:
      - action: rest_command.notes_context
        data:
          query: "{{ query | default('') }}"
          max_chars: 6000
        response_variable: result
      - variables:
          notes:
            context: "{{ result.content.context if result.status == 200 else 'Notes are unavailable right now.' }}"
      - stop: "Done"
        response_variable: notes
```

Then ask your assistant things like *"What's left on the shopping list?"* or *"What did I write about the boiler service?"*.

### As background for a one-off question

```yaml
script:
  ask_about_notes:
    alias: "Ask about my notes"
    fields:
      question:
        selector:
          text:
    sequence:
      - action: rest_command.notes_context
        data:
          query: ""
          max_chars: 8000
        response_variable: notes
      - action: conversation.process
        data:
          agent_id: conversation.claude  # your AI conversation agent
          text: >
            Here are my notes:

            {{ notes.content.context }}

            Using only those notes, answer: {{ question }}
        response_variable: answer
      - action: notify.mobile_app_phone
        data:
          message: "{{ answer.response.speech.plain.speech }}"
```

## Troubleshooting

| You see | Do this |
|---|---|
| `401` | The token is wrong or was revoked. Check `secrets.yaml` has `Bearer ` before it |
| `403` | The token lacks a permission. Make a new one with the right boxes ticked |
| `429` | Too many requests. Raise `scan_interval`; 60 requests a minute is the limit |
| Sensor shows `unknown` | Open the URL with curl and the token to see the error message |
| Webhook never arrives | Your Home Assistant URL must be public https. Use **Test** in Notes and check its last response |
