import { AbstractInputSuggest, App, Notice, PluginSettingTab, Setting, TFile, normalizePath, setIcon } from "obsidian";
import { DEFAULT_ATTACHMENT_FOLDER } from "./attachments";
import type ConvertToMarkdownPlugin from "./main";
import { COMMUNITY_PLUGIN_URL, PluginVersionStatus } from "./pluginVersion";
import { DOCUMENT_TYPES, DocumentType } from "./types";

export interface ConvertToMarkdownSettings {
  /** Where the converted note is written. */
  outputLocation: "sameFolder" | "folder";
  /** Vault-relative folder used when outputLocation is "folder". */
  outputFolder: string;
  /** Copy images out of the source file into the vault and embed them. */
  extractImages: boolean;
  /** Whether images follow attachmentFolder or Obsidian's own attachment setting. */
  attachmentLocation: "plugin" | "obsidian";
  /** Folder template for images when attachmentLocation is "plugin"; see attachmentFolderFor. */
  attachmentFolder: string;
  /** Vault folder holding the OCR engine files, or "" to download them. */
  ocrDataFolder: string;
  /** Convert spreadsheet sheets Excel has marked hidden. */
  includeHiddenSheets: boolean;
  /** Which way round an all-number date is read when converting as a document type. */
  dateOrder: "system" | "dmy" | "mdy";
  /** Per document type, by id: the user's template note and extra labels. */
  documentTypes: Record<string, DocumentTypeSettings>;
  /** Embed the original PDF in the note, above or below the converted text. */
  embedOriginal: "off" | "above" | "below";
  /** Record the source file and conversion date in the note's frontmatter. */
  addFrontmatter: boolean;
  /** List anything the extractor dropped or guessed at the end of the note. */
  addConversionNotes: boolean;
  /** Open the note once it's written. */
  openAfterConvert: boolean;
}

export interface DocumentTypeSettings {
  /** Vault path of the template note, or "" for the built-in template. */
  template: string;
  /** Extra labels per field key, comma-separated as typed. */
  labels: Record<string, string>;
}

export const DEFAULT_SETTINGS: ConvertToMarkdownSettings = {
  outputLocation: "sameFolder",
  outputFolder: "Converted",
  extractImages: true,
  attachmentLocation: "plugin",
  attachmentFolder: DEFAULT_ATTACHMENT_FOLDER,
  ocrDataFolder: "",
  includeHiddenSheets: true,
  embedOriginal: "off",
  dateOrder: "system",
  documentTypes: {},
  addFrontmatter: true,
  addConversionNotes: true,
  openAfterConvert: true,
};

/** `icon` is the plugin's own ribbon icon, so the tile matches what users see once it's installed
 *  (AI Skills Manager's is a custom icon; Lucide's "shapes" is the one it's drawn from). */
const RELATED_PLUGINS: { name: string; desc: string; url: string; icon: string }[] = [
  {
    name: "AI Skills Manager",
    desc: "Manages AI skills, agents, commands and rules for Claude, Codex and more. Pairs with converting: turn existing documentation, PDFs or slide decks into Markdown here, then shape the notes into skills or rules there.",
    url: "https://community.obsidian.md/plugins/ai-skills-manager",
    icon: "shapes",
  },
  {
    name: "Terminus",
    desc: "A real terminal inside Obsidian with Claude Code support, including a panel for reviewing and accepting file edits. Handy for pointing an AI tool at converted notes without leaving the vault.",
    url: "https://community.obsidian.md/plugins/terminus",
    icon: "square-terminal",
  },
  {
    name: "Working Tabs",
    desc: "Groups open tabs into named spaces by task instead of folder. Keeps an original file and the notes converted from it together while you check them over.",
    url: "https://community.obsidian.md/plugins/working-tabs",
    icon: "layout-panel-left",
  },
];

/** Icon tile + "View plugin" button on a related plugin's row. */
function renderRelatedPlugin(setting: Setting, plugin: (typeof RELATED_PLUGINS)[number]): void {
  setting.addButton((btn) => btn.setButtonText("View plugin").onClick(() => window.open(plugin.url, "_blank")));
  setting.settingEl.addClass("convert-to-markdown-related-plugin");
  const tile = createDiv({ cls: "convert-to-markdown-related-plugin-icon", attr: { "aria-hidden": "true" } });
  setIcon(tile, plugin.icon);
  setting.settingEl.prepend(tile);
}

/** Installed version plus update status, refreshed with a fresh check each time settings opens. */
function renderVersionSetting(setting: Setting, plugin: ConvertToMarkdownPlugin): void {
  const apply = (status: PluginVersionStatus) => {
    setting.setName("Version");
    setting.controlEl.empty();
    if (status.state === "outdated") {
      setting.setDesc(`Installed ${status.installed}. Version ${status.latest} is available with the latest fixes and features.`);
      setting.addButton((btn) => btn.setButtonText("Update").setCta().onClick(() => window.open(COMMUNITY_PLUGIN_URL)));
      return;
    }
    setting.setDesc(
      status.state === "current"
        ? `Installed ${status.installed}. You're on the latest version.`
        : `Installed ${status.installed}. Couldn't check for updates right now. Keep Convert to Markdown up to date from Community plugins to get the latest fixes.`
    );
    if (status.state === "unknown") {
      setting.addButton((btn) => btn.setButtonText("Open Community plugins").onClick(() => window.open(COMMUNITY_PLUGIN_URL)));
    }
    setting.addButton((btn) =>
      btn.setButtonText("Check for updates").onClick(async () => {
        btn.setDisabled(true).setButtonText("Checking...");
        const next = await plugin.checkPluginVersion();
        if (next.state === "current") new Notice("Convert to Markdown is up to date.");
        apply(next);
      })
    );
  };
  apply(plugin.pluginVersionStatus());
  void plugin.checkPluginVersion().then(apply);
}

export class ConvertToMarkdownSettingTab extends PluginSettingTab {
  constructor(app: App, private readonly plugin: ConvertToMarkdownPlugin) {
    super(app, plugin);
  }

  /**
   * Obsidian's newer declarative settings API (`getSettingDefinitions`) would
   * get this tab into the app's own settings search, but it's only available
   * since 1.13.0 — and this plugin's manifest targets 1.7.2, all the way back
   * to when it only read PDFs. Implementing it anyway would mean the source
   * referencing an API newer than the floor the manifest declares, which a
   * plugin-store review flags regardless of whether the code guards it at
   * runtime. Broad compatibility wins here, so this stays a plain
   * `PluginSettingTab` until the floor moves.
   */
  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    renderVersionSetting(new Setting(containerEl), this.plugin);

    new Setting(containerEl)
      .setName("Save converted notes")
      .setDesc("Where to put the Markdown note.")
      .addDropdown((dropdown) =>
        dropdown
          .addOption("sameFolder", "Next to the original file")
          .addOption("folder", "In a specific folder")
          .setValue(this.plugin.settings.outputLocation)
          .onChange(async (value) => {
            this.plugin.settings.outputLocation = value === "folder" ? "folder" : "sameFolder";
            await this.plugin.saveSettings();
            this.display();
          })
      );

    if (this.plugin.settings.outputLocation === "folder") {
      new Setting(containerEl)
        .setName("Output folder")
        .setDesc("Vault-relative path. Created if it doesn't exist.")
        .addText((text) =>
          text
            .setPlaceholder("Converted")
            .setValue(this.plugin.settings.outputFolder)
            .onChange(async (value) => {
              this.plugin.settings.outputFolder = normalizePath(value.trim() || "Converted");
              await this.plugin.saveSettings();
            })
        );
    }

    new Setting(containerEl)
      .setName("Open after converting")
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.openAfterConvert).onChange(async (value) => {
          this.plugin.settings.openAfterConvert = value;
          await this.plugin.saveSettings();
        })
      );

    new Setting(containerEl).setName("Note contents").setHeading();

    new Setting(containerEl)
      .setName("Add frontmatter")
      .setDesc("Record the source file and conversion date at the top of the note.")
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.addFrontmatter).onChange(async (value) => {
          this.plugin.settings.addFrontmatter = value;
          await this.plugin.saveSettings();
        })
      );

    new Setting(containerEl)
      .setName("Add conversion notes")
      .setDesc("List what the converter skipped, such as images, hidden sheets and pages with no text layer.")
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.addConversionNotes).onChange(async (value) => {
          this.plugin.settings.addConversionNotes = value;
          await this.plugin.saveSettings();
        })
      );

    new Setting(containerEl)
      .setName("Embed the original PDF")
      .setDesc(
        "Show the PDF itself in the note, alongside the converted text, for documents where the layout " +
          "matters as much as the words, such as an invoice, a form or a statement. Obsidian displays it as a " +
          "scrollable viewer. The PDF stays where it is; the note just shows it."
      )
      .addDropdown((dropdown) =>
        dropdown
          .addOption("off", "Don't embed")
          .addOption("above", "Above the converted text")
          .addOption("below", "Below the converted text")
          .setValue(this.plugin.settings.embedOriginal)
          .onChange(async (value) => {
            this.plugin.settings.embedOriginal = value === "above" || value === "below" ? value : "off";
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl).setName("Images").setHeading();

    new Setting(containerEl)
      .setName("Extract images")
      .setDesc(
        "Copy images out of the document into an attachments folder and embed them. An image file " +
          "being converted is moved there itself. Turn off for text-only notes."
      )
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.extractImages).onChange(async (value) => {
          this.plugin.settings.extractImages = value;
          await this.plugin.saveSettings();
          this.display();
        })
      );

    if (this.plugin.settings.extractImages) {
      new Setting(containerEl)
        .setName("Save images")
        .setDesc(
          "Where extracted images are written. Obsidian's choice follows Files and links → " +
            "Default location for new attachments, the same place pasted images go."
        )
        .addDropdown((dropdown) =>
          dropdown
            .addOption("plugin", "In the folder set below")
            .addOption("obsidian", "Where Obsidian puts attachments")
            .setValue(this.plugin.settings.attachmentLocation)
            .onChange(async (value) => {
              this.plugin.settings.attachmentLocation = value === "obsidian" ? "obsidian" : "plugin";
              await this.plugin.saveSettings();
              this.display();
            })
        );

      if (this.plugin.settings.attachmentLocation === "plugin") {
        const desc = createFragment((fragment) => {
          fragment.appendText(
            "Relative to the converted note. {{note}} is replaced by the note's name, " +
              "{{note_nospaces}} by the name with underscores for spaces."
          );
          fragment.createEl("br");
          fragment.appendText("XAttachment → a folder beside the note · ../assets → up one level · ");
          fragment.appendText("/Assets/{{note}} → from the vault root.");
          fragment.createEl("br");
          fragment.appendText(`Left empty, it goes back to the default, ${DEFAULT_ATTACHMENT_FOLDER}.`);
        });
        // The field always shows the folder actually in use. An empty field with
        // the default greyed out as its placeholder reads as already set, which
        // hides whether a value was ever chosen, so an empty saved value or a
        // cleared field is filled with the default it stands for.
        new Setting(containerEl)
          .setName("Image folder")
          .setDesc(desc)
          .addText((text) => {
            text
              .setPlaceholder(DEFAULT_ATTACHMENT_FOLDER)
              .setValue(this.plugin.settings.attachmentFolder.trim() || DEFAULT_ATTACHMENT_FOLDER)
              .onChange(async (value) => {
                this.plugin.settings.attachmentFolder = value.trim() || DEFAULT_ATTACHMENT_FOLDER;
                await this.plugin.saveSettings();
              });
            text.inputEl.addEventListener("blur", () => {
              if (text.getValue().trim() === "") text.setValue(DEFAULT_ATTACHMENT_FOLDER);
            });
          });
      }
    }

    new Setting(containerEl).setName("Spreadsheets").setHeading();

    new Setting(containerEl)
      .setName("Convert hidden sheets")
      .setDesc(
        "For .xlsx and .ods files. A hidden sheet is often the raw data a visible pivot table " +
          "summarises, so hidden sheets are converted like any other. Turn off to leave them out. They're " +
          "then listed by name in the conversion notes, and any sheet a visible formula, pivot table or " +
          "chart reads from is converted regardless."
      )
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.includeHiddenSheets).onChange(async (value) => {
          this.plugin.settings.includeHiddenSheets = value;
          await this.plugin.saveSettings();
        })
      );

    new Setting(containerEl).setName("Scans and images (OCR)").setHeading();
    containerEl.createEl("p", {
      cls: "setting-item-description",
      text:
        "Converting an image file, or a page of a scanned PDF (which is the same thing), runs local OCR. " +
        "No API key, and the image never leaves your machine. By default the recognition engine and " +
        "English training data (~9 MB) download on first use and are then cached; every conversion after " +
        "that works offline.",
    });

    new Setting(containerEl)
      .setName("OCR engine folder")
      .setDesc(
        "For machines where the CDN is blocked. Put tesseract-core-simd-lstm.wasm.js and " +
          "eng.traineddata in a vault folder and name it here, and OCR never touches the network. " +
          "Leave empty to download them on first use. See the README for the two download links."
      )
      .addText((text) =>
        text
          .setPlaceholder("(download on first use)")
          .setValue(this.plugin.settings.ocrDataFolder)
          .onChange(async (value) => {
            const trimmed = value.trim();
            this.plugin.settings.ocrDataFolder = trimmed === "" ? "" : normalizePath(trimmed);
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl).setName("Invoices and statements").setHeading();

    new Setting(containerEl)
      .setName("Date order")
      .setDesc(
        "Which way round a date written all in numbers is read on an invoice, receipt or statement. " +
          "06/10/2026 is 6 October in most of the world and June 10 in the US. Dates that could be read " +
          "either way are listed in the note's ambiguous_fields property so you can check them."
      )
      .addDropdown((dropdown) =>
        dropdown
          .addOption("system", "From your system's language")
          .addOption("dmy", "Day first (06/10 is 6 October)")
          .addOption("mdy", "Month first (06/10 is June 10)")
          .setValue(this.plugin.settings.dateOrder)
          .onChange(async (value) => {
            this.plugin.settings.dateOrder = value === "dmy" || value === "mdy" ? value : "system";
            await this.plugin.saveSettings();
          })
      );

    // A heading groups everything after it, so each type's own settings sit under one of their own.
    for (const type of DOCUMENT_TYPES) this.displayDocumentType(containerEl, type);

    new Setting(containerEl).setName("Support").setHeading();
    new Setting(containerEl)
      .setName("Report a bug or request a feature")
      .setDesc(
        "Opens a new issue on the Convert to Markdown GitHub repo. For a file that converts badly, say what " +
          "kind of file it is and what went wrong, and attach it if it's nothing private."
      )
      .addButton((btn) =>
        btn.setButtonText("Open GitHub issues").onClick(() => {
          window.open("https://github.com/NoteNerdOfficial/convert-to-markdown/issues/new", "_blank");
        })
      );

    new Setting(containerEl)
      .setName("Buy me a coffee")
      .setDesc("Convert to Markdown is free and built by one person. If it saves you time, a coffee helps keep it going.")
      .addButton((btn) =>
        btn.setButtonText("Buy me a coffee").onClick(() => {
          window.open("https://buymeacoffee.com/notenerd", "_blank");
        })
      );

    new Setting(containerEl).setName("Related plugins").setHeading();
    containerEl.createEl("p", {
      text: "Other community plugins that pair well with Convert to Markdown.",
      cls: "setting-item-description",
    });
    for (const plugin of RELATED_PLUGINS) {
      renderRelatedPlugin(new Setting(containerEl).setName(plugin.name).setDesc(plugin.desc), plugin);
    }
  }

  /**
   * A document type's own settings: the template its notes are laid out by,
   * and labels to read its fields by besides the built-in ones.
   */
  private displayDocumentType(containerEl: HTMLElement, type: DocumentType): void {
    const settings = this.typeSettings(type);
    const heading = type.name.charAt(0).toUpperCase() + type.name.slice(1);
    new Setting(containerEl).setName(heading).setHeading();

    const templateDesc = createFragment((fragment) => {
      fragment.appendText(
        "A note to lay out converted notes by, with placeholders like {{vendor}}, {{total}}, {{original}} " +
          "and {{content}} for the whole conversion. Leave empty for the built-in template. The note's " +
          "source and coverage properties are always added, whatever the template says."
      );
    });
    new Setting(containerEl)
      .setName("Template note")
      .setDesc(templateDesc)
      .addText((text) => {
        text.setPlaceholder("(built-in template)").setValue(settings.template);
        new MarkdownFileSuggest(this.app, text.inputEl).onSelect(async (file) => {
          text.setValue(file.path);
          settings.template = file.path;
          await this.plugin.saveSettings();
        });
        text.onChange(async (value) => {
          settings.template = value.trim() === "" ? "" : normalizePath(value.trim());
          await this.plugin.saveSettings();
        });
      })
      .addButton((button) =>
        button
          .setButtonText("Create from built-in")
          .setTooltip("Write the built-in template into a new note to start from, and use it")
          .onClick(async () => {
            // Named from the id: a type's display name can hold a slash.
            const name = `${type.id.charAt(0).toUpperCase()}${type.id.slice(1)} template`;
            const file = await this.app.vault.create(availableName(this.app, name), type.defaultTemplate);
            settings.template = file.path;
            await this.plugin.saveSettings();
            this.display();
            await this.app.workspace.getLeaf(true).openFile(file);
          })
      );

    // The field list is long and rarely needed, so it starts folded.
    const details = containerEl.createEl("details");
    details.createEl("summary", { text: "Extra labels to read fields by" });
    details.createEl("p", {
      cls: "setting-item-description",
      text:
        "If your documents print a field under a label that isn't recognised, add it here, separated by " +
        "commas. It's matched whole and ignoring case, like the built-in ones.",
    });
    for (const field of type.fields) {
      new Setting(details)
        .setName(field.name)
        .setDesc(`Built in: ${field.labels.slice(0, 6).join(", ")}${field.labels.length > 6 ? ", …" : ""}`)
        .addText((text) =>
          text.setValue(settings.labels[field.key] ?? "").onChange(async (value) => {
            settings.labels[field.key] = value;
            await this.plugin.saveSettings();
          })
        );
    }
  }

  /** The type's settings, created on first use. */
  private typeSettings(type: DocumentType): DocumentTypeSettings {
    const all = this.plugin.settings.documentTypes;
    all[type.id] ??= { template: "", labels: {} };
    all[type.id].labels ??= {};
    return all[type.id];
  }
}

/** A vault-root note path that's free: "Invoice template.md", then "Invoice template 1.md". */
function availableName(app: App, base: string): string {
  let path = `${base}.md`;
  for (let index = 1; app.vault.getAbstractFileByPath(path); index++) path = `${base} ${index}.md`;
  return path;
}

/** Suggests the vault's Markdown notes as you type a path. */
class MarkdownFileSuggest extends AbstractInputSuggest<TFile> {
  protected getSuggestions(query: string): TFile[] {
    const lower = query.toLowerCase();
    return this.app.vault
      .getMarkdownFiles()
      .filter((file) => file.path.toLowerCase().includes(lower))
      .slice(0, 50);
  }

  renderSuggestion(file: TFile, el: HTMLElement): void {
    el.setText(file.path);
  }
}
