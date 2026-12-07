# Research format: proddock.research.v1

The one format every import path understands. Claude (or a researcher) produces it; the
**Import Research** page validates it, shows a preview you can edit, and saves the records as
unpublished drafts in today's batch. Nothing is sent to an AI service by the app.

- **Paste JSON** (recommended): the full format below, including several contacts, sources,
  findings and a per-criterion score.
- **Upload a file**: JSON in this format; CSV/XLSX through column mapping; PDF, DOCX, TXT or
  Markdown through the local document reader (see Limitations in the README).
- **Spreadsheet template**: `/api/import-template`, or *Download CSV template* on the Import page.

## The reusable Claude prompt

On the Import page, **Copy instructions for Claude** copies this prompt with the campaign's real
client name, services and scorecard filled in. The version below has placeholders. Paste it into
Claude together with your research request (for example: "Research 30 Delhi NCR developers with a
clubhouse or sports facility under construction").

````text
You are preparing researched B2B prospects for import into ProdDock Workspace for <CLIENT NAME> (campaign: <CAMPAIGN NAME>).

Return ONLY one JSON object (no commentary, no Markdown fences) that follows the schema "proddock.research.v1" below.

Rules:
1. One entry in "prospects" per organisation researched. Include every prospect from this research.
2. Only include facts found in your sources. Never invent, guess or construct email addresses, names, phone numbers, dates, figures or URLs.
3. If something is unknown, use null (or leave the list empty). Do not write placeholder text such as "N/A", "TBC" or "unknown".
4. Contacts: give a person's name only if a source names them. If only a role is known, set "name" to null and give "job_title". Include a business email only if it is published; set "verification" accordingly ("email_unavailable" when none was found).
5. Sources: list every source used, with publication, URL and publication date (YYYY-MM-DD) where available.
6. Findings: mark each as "confirmed" (stated by the organisation), "reported" (media) or "hypothesis" (your inference).
7. Score each prospect against these criteria and only those you could actually assess:
   - "<Criterion 1>" (+3)
   - "<Criterion 2>" (+3)
   - "<Criterion 3>" (+3)
   Put assessed criteria in "score.breakdown" using these exact names, and the total in "score.total" with "score.max": 9. Each criterion is met in full or not at all: give its full points with "status": "awarded", or 0 with "not_awarded". If you did not assess a criterion, leave it out rather than guessing.
8. Put anything still uncertain in "opportunity.needs_verification" and "opportunity.risks".
9. "internal_notes" is private to ProdDock. Everything else may be shown to the client, so keep it professional and factual.
10. The client's services: <what the client sells, from the campaign's Services setting>

Schema:
{"$schema":"https://json-schema.org/draft/2020-12/schema","$id":"proddock.research.v1","title":"ProdDock researched prospects","type":"object","required":["schema","prospects"],"additionalProperties":false,"properties":{"schema":{"const":"proddock.research.v1"},"research_date":{"type":["string","null"],"format":"date","description":"YYYY-MM-DD, the day the research was done."},"prospects":{"type":"array","minItems":1,"maxItems":500,"items":{"type":"object","required":["organisation"],"additionalProperties":false,"properties":{"ref":{"type":["string","null"],"maxLength":120,"description":"Your own stable reference for this record, e.g. GS-2026-12-08-01. Optional."},"organisation":{"type":"object","required":["name"],"additionalProperties":false,"properties":{"name":{"type":"string","minLength":1,"maxLength":300,"description":"Legal or trading name of the organisation."},"website":{"type":["string","null"],"maxLength":500,"description":"Official website, e.g. https://example.com. Null if not found."},"industry":{"type":["string","null"],"maxLength":200,"description":"e.g. Real estate development."},"category":{"type":["string","null"],"maxLength":200,"description":"Organisation category, e.g. Private members' club."},"country":{"type":["string","null"],"maxLength":120,"description":"Country."},"region":{"type":["string","null"],"maxLength":120,"description":"State or region."},"city":{"type":["string","null"],"maxLength":120,"description":"City."},"address":{"type":["string","null"],"maxLength":500,"description":"Address or more precise location, e.g. Sector 88A, Gurugram."},"description":{"type":["string","null"],"maxLength":8000,"description":"One or two sentences about the organisation."},"parent_company":{"type":["string","null"],"maxLength":300,"description":"Parent or group company, if any."}}},"opportunity":{"type":"object","additionalProperties":false,"properties":{"project_name":{"type":["string","null"],"maxLength":300,"description":"Specific project, development or facility, e.g. Club Elixir."},"details":{"type":["string","null"],"maxLength":8000,"description":"What the project or opportunity is, from the sources."},"why_selected":{"type":["string","null"],"maxLength":8000,"description":"Why this organisation fits the client's services."},"why_now":{"type":["string","null"],"maxLength":8000,"description":"Why the timing is relevant now."},"relevant_service":{"type":["string","null"],"maxLength":1000,"description":"Which of the client's services is relevant."},"business_requirement":{"type":["string","null"],"maxLength":8000,"description":"The likely requirement or need."},"project_stage":{"type":["string","null"],"maxLength":500,"description":"e.g. Proposed, under construction, operating."},"timeframe":{"type":["string","null"],"maxLength":500,"description":"e.g. Completion planned for 2032."},"commercial_opportunity":{"type":["string","null"],"maxLength":8000,"description":"Size or nature of the commercial opportunity, if known."},"risks":{"type":["string","null"],"maxLength":8000,"description":"Risks and uncertainties."},"competitor_relationship":{"type":["string","null"],"maxLength":8000,"description":"Any known competitor or existing supplier relationship."},"needs_verification":{"type":["string","null"],"maxLength":8000,"description":"What must be confirmed before outreach."}}},"outreach":{"type":"object","additionalProperties":false,"properties":{"suggested_approach":{"type":["string","null"],"maxLength":8000,"description":"Recommended opening approach for the first email."},"positioning":{"type":["string","null"],"maxLength":8000,"description":"How to position the client."},"personalisation_angle":{"type":["string","null"],"maxLength":8000,"description":"Specific detail to personalise the message."},"value_proposition":{"type":["string","null"],"maxLength":8000,"description":"The value to this prospect."},"suggested_next_action":{"type":["string","null"],"maxLength":1000,"description":"The next step to propose."},"objections":{"type":["string","null"],"maxLength":8000,"description":"Likely objections."}}},"contacts":{"type":"array","maxItems":20,"items":{"type":"object","additionalProperties":false,"properties":{"name":{"type":["string","null"],"maxLength":200,"description":"Person's full name. Null if only a role is known."},"job_title":{"type":["string","null"],"maxLength":200,"description":"Job title or role. Required when name is null."},"department":{"type":["string","null"],"maxLength":200,"description":"Department or team."},"email":{"type":["string","null"],"format":"email","maxLength":254,"description":"Business email ONLY if published in a source. Never guessed or constructed."},"verification":{"type":["string","null"],"enum":["verified_externally","unverified","role_based","email_unavailable","requires_verification",null],"description":"Email status. email_unavailable when no email was found."},"profile_url":{"type":["string","null"],"maxLength":500,"description":"Public profile link, if found."},"phone":{"type":["string","null"],"maxLength":60,"description":"Business phone, if published."},"source":{"type":["string","null"],"maxLength":500,"description":"Where the contact was found."},"notes":{"type":["string","null"],"maxLength":2000,"description":"Why this contact is relevant, or who else to approach."},"primary":{"type":"boolean","description":"True for the main contact (at most one)."}}}},"sources":{"type":"array","maxItems":40,"items":{"type":"object","additionalProperties":false,"properties":{"title":{"type":["string","null"],"maxLength":400,"description":"Article or page title."},"publication":{"type":["string","null"],"maxLength":300,"description":"Publisher, e.g. The Realty Today."},"url":{"type":["string","null"],"maxLength":1000,"description":"Link to the source."},"published_on":{"type":["string","null"],"format":"date","description":"YYYY-MM-DD."},"accessed_on":{"type":["string","null"],"format":"date","description":"YYYY-MM-DD."},"finding":{"type":["string","null"],"maxLength":8000,"description":"What this source establishes."},"reliability":{"type":["string","null"],"enum":["primary_source","reputable_media","secondary","unverified","not_assessed",null]}}}},"findings":{"type":"array","maxItems":40,"items":{"type":"object","required":["statement","basis"],"additionalProperties":false,"properties":{"statement":{"type":"string","maxLength":2000},"basis":{"enum":["confirmed","reported","hypothesis"],"description":"confirmed = stated by the organisation; reported = from media; hypothesis = your inference."},"source":{"type":["string","null"],"maxLength":300,"description":"Source title for this finding."}}}},"score":{"type":["object","null"],"additionalProperties":false,"properties":{"total":{"type":["number","null"],"description":"Overall fit score."},"max":{"type":["number","null"],"description":"Maximum possible score."},"breakdown":{"type":"array","description":"Only criteria you actually assessed. Use the campaign scorecard's exact criterion names.","items":{"type":"object","required":["criterion","status"],"additionalProperties":false,"properties":{"criterion":{"type":"string","maxLength":300},"points":{"type":["number","null"]},"status":{"enum":["awarded","not_awarded","unverified"]},"justification":{"type":["string","null"],"maxLength":1000,"description":"Why."}}}},"note":{"type":["string","null"],"maxLength":1000,"description":"Anything about how the score was reached."}}},"priority":{"type":["string","null"],"enum":["high","medium","low",null],"description":"Outreach priority."},"confidence":{"type":["string","null"],"enum":["high","medium","low",null],"description":"Research confidence: how sure you are of the facts."},"internal_notes":{"type":["string","null"],"maxLength":8000,"description":"Notes for ProdDock only. Never shown to the client."}}}}}}

Example of the expected shape (illustrative values only, do not reuse them):
{
  "schema": "proddock.research.v1",
  "research_date": "2026-12-08",
  "prospects": [
    {
      "ref": "GS-2026-12-08-01",
      "organisation": {
        "name": "Example Developers Ltd",
        "website": "https://example.com",
        "industry": "Real estate development",
        "category": "Residential development",
        "country": "India",
        "region": "Haryana",
        "city": "Gurugram",
        "address": "Sector 00, Gurugram",
        "description": null,
        "parent_company": null
      },
      "opportunity": {
        "project_name": "Example Residences",
        "details": "Launch coverage describes a clubhouse with two padel courts and a tennis court; completion planned for 2029.",
        "why_selected": "Named racket-sports amenities match the client's court installation services.",
        "why_now": "The project is pre-construction, so court specifications are not yet fixed.",
        "relevant_service": "Padel and tennis court construction",
        "business_requirement": null,
        "project_stage": "Launched, pre-construction",
        "timeframe": "Completion 2029",
        "commercial_opportunity": null,
        "risks": "Procurement may already be assigned to a main contractor.",
        "competitor_relationship": null,
        "needs_verification": "Whether the court package has been tendered."
      },
      "outreach": {
        "suggested_approach": "Offer early technical input on court layout and surfaces.",
        "positioning": null,
        "personalisation_angle": "Reference the two planned padel courts.",
        "value_proposition": null,
        "suggested_next_action": "Short call with the projects team.",
        "objections": null
      },
      "contacts": [
        {
          "name": "Jane Example",
          "job_title": "Head of Projects",
          "department": null,
          "email": null,
          "verification": "email_unavailable",
          "profile_url": null,
          "phone": null,
          "source": "Company website, leadership page",
          "notes": null,
          "primary": true
        },
        {
          "name": null,
          "job_title": "Procurement team",
          "department": "Procurement",
          "email": "procurement@example.com",
          "verification": "role_based",
          "profile_url": null,
          "phone": null,
          "source": "Company website, contact page",
          "notes": null,
          "primary": false
        }
      ],
      "sources": [
        {
          "title": "Example Residences launch",
          "publication": "Example Realty News",
          "url": "https://news.example.com/article",
          "published_on": "2026-11-20",
          "accessed_on": "2026-12-08",
          "finding": "Two padel courts and a tennis court planned.",
          "reliability": "reputable_media"
        }
      ],
      "findings": [
        {
          "statement": "Two padel courts are planned in the clubhouse.",
          "basis": "reported",
          "source": "Example Residences launch"
        }
      ],
      "score": {
        "total": 7,
        "max": 9,
        "breakdown": [],
        "note": "Overall score; breakdown not assessed."
      },
      "priority": "high",
      "confidence": "medium",
      "internal_notes": null
    }
  ]
}
````

## JSON schema

**Copy JSON schema** on the Import page copies exactly this (JSON Schema 2020-12).

````json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "proddock.research.v1",
  "title": "ProdDock researched prospects",
  "type": "object",
  "required": [
    "schema",
    "prospects"
  ],
  "additionalProperties": false,
  "properties": {
    "schema": {
      "const": "proddock.research.v1"
    },
    "research_date": {
      "type": [
        "string",
        "null"
      ],
      "format": "date",
      "description": "YYYY-MM-DD, the day the research was done."
    },
    "prospects": {
      "type": "array",
      "minItems": 1,
      "maxItems": 500,
      "items": {
        "type": "object",
        "required": [
          "organisation"
        ],
        "additionalProperties": false,
        "properties": {
          "ref": {
            "type": [
              "string",
              "null"
            ],
            "maxLength": 120,
            "description": "Your own stable reference for this record, e.g. GS-2026-12-08-01. Optional."
          },
          "organisation": {
            "type": "object",
            "required": [
              "name"
            ],
            "additionalProperties": false,
            "properties": {
              "name": {
                "type": "string",
                "minLength": 1,
                "maxLength": 300,
                "description": "Legal or trading name of the organisation."
              },
              "website": {
                "type": [
                  "string",
                  "null"
                ],
                "maxLength": 500,
                "description": "Official website, e.g. https://example.com. Null if not found."
              },
              "industry": {
                "type": [
                  "string",
                  "null"
                ],
                "maxLength": 200,
                "description": "e.g. Real estate development."
              },
              "category": {
                "type": [
                  "string",
                  "null"
                ],
                "maxLength": 200,
                "description": "Organisation category, e.g. Private members' club."
              },
              "country": {
                "type": [
                  "string",
                  "null"
                ],
                "maxLength": 120,
                "description": "Country."
              },
              "region": {
                "type": [
                  "string",
                  "null"
                ],
                "maxLength": 120,
                "description": "State or region."
              },
              "city": {
                "type": [
                  "string",
                  "null"
                ],
                "maxLength": 120,
                "description": "City."
              },
              "address": {
                "type": [
                  "string",
                  "null"
                ],
                "maxLength": 500,
                "description": "Address or more precise location, e.g. Sector 88A, Gurugram."
              },
              "description": {
                "type": [
                  "string",
                  "null"
                ],
                "maxLength": 8000,
                "description": "One or two sentences about the organisation."
              },
              "parent_company": {
                "type": [
                  "string",
                  "null"
                ],
                "maxLength": 300,
                "description": "Parent or group company, if any."
              }
            }
          },
          "opportunity": {
            "type": "object",
            "additionalProperties": false,
            "properties": {
              "project_name": {
                "type": [
                  "string",
                  "null"
                ],
                "maxLength": 300,
                "description": "Specific project, development or facility, e.g. Club Elixir."
              },
              "details": {
                "type": [
                  "string",
                  "null"
                ],
                "maxLength": 8000,
                "description": "What the project or opportunity is, from the sources."
              },
              "why_selected": {
                "type": [
                  "string",
                  "null"
                ],
                "maxLength": 8000,
                "description": "Why this organisation fits the client's services."
              },
              "why_now": {
                "type": [
                  "string",
                  "null"
                ],
                "maxLength": 8000,
                "description": "Why the timing is relevant now."
              },
              "relevant_service": {
                "type": [
                  "string",
                  "null"
                ],
                "maxLength": 1000,
                "description": "Which of the client's services is relevant."
              },
              "business_requirement": {
                "type": [
                  "string",
                  "null"
                ],
                "maxLength": 8000,
                "description": "The likely requirement or need."
              },
              "project_stage": {
                "type": [
                  "string",
                  "null"
                ],
                "maxLength": 500,
                "description": "e.g. Proposed, under construction, operating."
              },
              "timeframe": {
                "type": [
                  "string",
                  "null"
                ],
                "maxLength": 500,
                "description": "e.g. Completion planned for 2032."
              },
              "commercial_opportunity": {
                "type": [
                  "string",
                  "null"
                ],
                "maxLength": 8000,
                "description": "Size or nature of the commercial opportunity, if known."
              },
              "risks": {
                "type": [
                  "string",
                  "null"
                ],
                "maxLength": 8000,
                "description": "Risks and uncertainties."
              },
              "competitor_relationship": {
                "type": [
                  "string",
                  "null"
                ],
                "maxLength": 8000,
                "description": "Any known competitor or existing supplier relationship."
              },
              "needs_verification": {
                "type": [
                  "string",
                  "null"
                ],
                "maxLength": 8000,
                "description": "What must be confirmed before outreach."
              }
            }
          },
          "outreach": {
            "type": "object",
            "additionalProperties": false,
            "properties": {
              "suggested_approach": {
                "type": [
                  "string",
                  "null"
                ],
                "maxLength": 8000,
                "description": "Recommended opening approach for the first email."
              },
              "positioning": {
                "type": [
                  "string",
                  "null"
                ],
                "maxLength": 8000,
                "description": "How to position the client."
              },
              "personalisation_angle": {
                "type": [
                  "string",
                  "null"
                ],
                "maxLength": 8000,
                "description": "Specific detail to personalise the message."
              },
              "value_proposition": {
                "type": [
                  "string",
                  "null"
                ],
                "maxLength": 8000,
                "description": "The value to this prospect."
              },
              "suggested_next_action": {
                "type": [
                  "string",
                  "null"
                ],
                "maxLength": 1000,
                "description": "The next step to propose."
              },
              "objections": {
                "type": [
                  "string",
                  "null"
                ],
                "maxLength": 8000,
                "description": "Likely objections."
              }
            }
          },
          "contacts": {
            "type": "array",
            "maxItems": 20,
            "items": {
              "type": "object",
              "additionalProperties": false,
              "properties": {
                "name": {
                  "type": [
                    "string",
                    "null"
                  ],
                  "maxLength": 200,
                  "description": "Person's full name. Null if only a role is known."
                },
                "job_title": {
                  "type": [
                    "string",
                    "null"
                  ],
                  "maxLength": 200,
                  "description": "Job title or role. Required when name is null."
                },
                "department": {
                  "type": [
                    "string",
                    "null"
                  ],
                  "maxLength": 200,
                  "description": "Department or team."
                },
                "email": {
                  "type": [
                    "string",
                    "null"
                  ],
                  "format": "email",
                  "maxLength": 254,
                  "description": "Business email ONLY if published in a source. Never guessed or constructed."
                },
                "verification": {
                  "type": [
                    "string",
                    "null"
                  ],
                  "enum": [
                    "verified_externally",
                    "unverified",
                    "role_based",
                    "email_unavailable",
                    "requires_verification",
                    null
                  ],
                  "description": "Email status. email_unavailable when no email was found."
                },
                "profile_url": {
                  "type": [
                    "string",
                    "null"
                  ],
                  "maxLength": 500,
                  "description": "Public profile link, if found."
                },
                "phone": {
                  "type": [
                    "string",
                    "null"
                  ],
                  "maxLength": 60,
                  "description": "Business phone, if published."
                },
                "source": {
                  "type": [
                    "string",
                    "null"
                  ],
                  "maxLength": 500,
                  "description": "Where the contact was found."
                },
                "notes": {
                  "type": [
                    "string",
                    "null"
                  ],
                  "maxLength": 2000,
                  "description": "Why this contact is relevant, or who else to approach."
                },
                "primary": {
                  "type": "boolean",
                  "description": "True for the main contact (at most one)."
                }
              }
            }
          },
          "sources": {
            "type": "array",
            "maxItems": 40,
            "items": {
              "type": "object",
              "additionalProperties": false,
              "properties": {
                "title": {
                  "type": [
                    "string",
                    "null"
                  ],
                  "maxLength": 400,
                  "description": "Article or page title."
                },
                "publication": {
                  "type": [
                    "string",
                    "null"
                  ],
                  "maxLength": 300,
                  "description": "Publisher, e.g. The Realty Today."
                },
                "url": {
                  "type": [
                    "string",
                    "null"
                  ],
                  "maxLength": 1000,
                  "description": "Link to the source."
                },
                "published_on": {
                  "type": [
                    "string",
                    "null"
                  ],
                  "format": "date",
                  "description": "YYYY-MM-DD."
                },
                "accessed_on": {
                  "type": [
                    "string",
                    "null"
                  ],
                  "format": "date",
                  "description": "YYYY-MM-DD."
                },
                "finding": {
                  "type": [
                    "string",
                    "null"
                  ],
                  "maxLength": 8000,
                  "description": "What this source establishes."
                },
                "reliability": {
                  "type": [
                    "string",
                    "null"
                  ],
                  "enum": [
                    "primary_source",
                    "reputable_media",
                    "secondary",
                    "unverified",
                    "not_assessed",
                    null
                  ]
                }
              }
            }
          },
          "findings": {
            "type": "array",
            "maxItems": 40,
            "items": {
              "type": "object",
              "required": [
                "statement",
                "basis"
              ],
              "additionalProperties": false,
              "properties": {
                "statement": {
                  "type": "string",
                  "maxLength": 2000
                },
                "basis": {
                  "enum": [
                    "confirmed",
                    "reported",
                    "hypothesis"
                  ],
                  "description": "confirmed = stated by the organisation; reported = from media; hypothesis = your inference."
                },
                "source": {
                  "type": [
                    "string",
                    "null"
                  ],
                  "maxLength": 300,
                  "description": "Source title for this finding."
                }
              }
            }
          },
          "score": {
            "type": [
              "object",
              "null"
            ],
            "additionalProperties": false,
            "properties": {
              "total": {
                "type": [
                  "number",
                  "null"
                ],
                "description": "Overall fit score."
              },
              "max": {
                "type": [
                  "number",
                  "null"
                ],
                "description": "Maximum possible score."
              },
              "breakdown": {
                "type": "array",
                "description": "Only criteria you actually assessed. Use the campaign scorecard's exact criterion names.",
                "items": {
                  "type": "object",
                  "required": [
                    "criterion",
                    "status"
                  ],
                  "additionalProperties": false,
                  "properties": {
                    "criterion": {
                      "type": "string",
                      "maxLength": 300
                    },
                    "points": {
                      "type": [
                        "number",
                        "null"
                      ]
                    },
                    "status": {
                      "enum": [
                        "awarded",
                        "not_awarded",
                        "unverified"
                      ]
                    },
                    "justification": {
                      "type": [
                        "string",
                        "null"
                      ],
                      "maxLength": 1000,
                      "description": "Why."
                    }
                  }
                }
              },
              "note": {
                "type": [
                  "string",
                  "null"
                ],
                "maxLength": 1000,
                "description": "Anything about how the score was reached."
              }
            }
          },
          "priority": {
            "type": [
              "string",
              "null"
            ],
            "enum": [
              "high",
              "medium",
              "low",
              null
            ],
            "description": "Outreach priority."
          },
          "confidence": {
            "type": [
              "string",
              "null"
            ],
            "enum": [
              "high",
              "medium",
              "low",
              null
            ],
            "description": "Research confidence: how sure you are of the facts."
          },
          "internal_notes": {
            "type": [
              "string",
              "null"
            ],
            "maxLength": 8000,
            "description": "Notes for ProdDock only. Never shown to the client."
          }
        }
      }
    }
  }
}
````

## Example

**Download example JSON** gives this file. The organisation is fictional and only shows the shape.

````json
{
  "schema": "proddock.research.v1",
  "research_date": "2026-12-08",
  "prospects": [
    {
      "ref": "GS-2026-12-08-01",
      "organisation": {
        "name": "Example Developers Ltd",
        "website": "https://example.com",
        "industry": "Real estate development",
        "category": "Residential development",
        "country": "India",
        "region": "Haryana",
        "city": "Gurugram",
        "address": "Sector 00, Gurugram",
        "description": null,
        "parent_company": null
      },
      "opportunity": {
        "project_name": "Example Residences",
        "details": "Launch coverage describes a clubhouse with two padel courts and a tennis court; completion planned for 2029.",
        "why_selected": "Named racket-sports amenities match the client's court installation services.",
        "why_now": "The project is pre-construction, so court specifications are not yet fixed.",
        "relevant_service": "Padel and tennis court construction",
        "business_requirement": null,
        "project_stage": "Launched, pre-construction",
        "timeframe": "Completion 2029",
        "commercial_opportunity": null,
        "risks": "Procurement may already be assigned to a main contractor.",
        "competitor_relationship": null,
        "needs_verification": "Whether the court package has been tendered."
      },
      "outreach": {
        "suggested_approach": "Offer early technical input on court layout and surfaces.",
        "positioning": null,
        "personalisation_angle": "Reference the two planned padel courts.",
        "value_proposition": null,
        "suggested_next_action": "Short call with the projects team.",
        "objections": null
      },
      "contacts": [
        {
          "name": "Jane Example",
          "job_title": "Head of Projects",
          "department": null,
          "email": null,
          "verification": "email_unavailable",
          "profile_url": null,
          "phone": null,
          "source": "Company website, leadership page",
          "notes": null,
          "primary": true
        },
        {
          "name": null,
          "job_title": "Procurement team",
          "department": "Procurement",
          "email": "procurement@example.com",
          "verification": "role_based",
          "profile_url": null,
          "phone": null,
          "source": "Company website, contact page",
          "notes": null,
          "primary": false
        }
      ],
      "sources": [
        {
          "title": "Example Residences launch",
          "publication": "Example Realty News",
          "url": "https://news.example.com/article",
          "published_on": "2026-11-20",
          "accessed_on": "2026-12-08",
          "finding": "Two padel courts and a tennis court planned.",
          "reliability": "reputable_media"
        }
      ],
      "findings": [
        {
          "statement": "Two padel courts are planned in the clubhouse.",
          "basis": "reported",
          "source": "Example Residences launch"
        }
      ],
      "score": {
        "total": 7,
        "max": 9,
        "breakdown": [],
        "note": "Overall score; breakdown not assessed."
      },
      "priority": "high",
      "confidence": "medium",
      "internal_notes": null
    }
  ]
}
````

## Rules the importer applies

| Check | Result |
|---|---|
| Organisation name missing; website, URL or email invalid; contact with neither name nor title; more than one primary contact; source with neither title nor link; text that looks like a spreadsheet formula (`=`, `+` or `@` followed by a function, e.g. `=HYPERLINK(…)`); score not a number, above its maximum, or a maximum of 0 | **Error**: the row cannot be imported until fixed in the preview |
| Email not marked verified; score out of a different maximum than the scorecard; criteria not on the scorecard; partial points on a met/not-met criterion; breakdown not adding up to the total; below the qualification threshold; no reason for selection; no contact; no source | **Warning**: imported, and shown on the batch before publishing |
| No score, no email, no details, no location; unknown keys | **Info** |
| Same organisation, website domain or contact email as an existing prospect | Flagged as a possible duplicate. Unticked by default; tick to import anyway |
| Matches the client's exclusion list | Flagged. Unticked by default; tick to import anyway (outreach stays blocked) |
| Already imported into this campaign (same name, website and project) | Skipped. Re-sending the same import is safe |

Scorecard criteria are **met in full or not at all**. A breakdown is put on the scorecard only when
every criterion name matches, each criterion has its full points or 0, and the parts add up to the
total. Otherwise the overall score (e.g. 7/9) is kept and the supplied breakdown is saved in the
score note, so nothing is lost or invented.

`internal_notes` is private to ProdDock and never appears in anything the client sees.

## Spreadsheet columns

CSV/XLSX columns are matched automatically by name (common variations are recognised), and you
can change the mapping before importing. Template columns:

```text
ref,organisation_name,website,industry,category,country,region,city,address,description,parent_company,project_name,details,why_selected,why_now,relevant_service,project_stage,timeframe,risks,needs_verification,suggested_approach,value_proposition,priority,confidence,contact_name,contact_title,contact_email,contact_verification,contact_profile_url,contact_phone,contact2_name,contact2_title,contact2_email,contact2_verification,contact2_profile_url,contact2_phone,source_title,source_url,source_publication,source_date,source2_title,source2_url,source2_publication,source2_date,score,score_max,score_breakdown,internal_notes
```

A flat sheet holds at most three contacts and three sources per row. It cannot carry findings
with their basis, per-criterion justifications, or long outreach rationale fields; use JSON for
those. `score_breakdown` is written as `Criterion: points; Criterion: points`.

## Outreach messages (Outreach Desk → Import messages)

To record emails written elsewhere, give one message per prospect as JSON or CSV:

```json
[
  { "prospect_id": "…", "subject": "…", "body": "…" },
  { "email": "head.projects@example.com", "subject": "…", "body": "…" },
  { "organisation": "Example Developers Ltd", "subject": "…", "body": "…" }
]
```

Matching uses the prospect ID first, then a contact email recorded on the prospect, then the
organisation name. A message that matches no prospect, several prospects, or a prospect that
already has another message is not applied until you choose the prospect yourself.
