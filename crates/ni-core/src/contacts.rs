// The address book: recipients the person saved, each an address with a label, for the app's Send LTC, Send
// inscription, rune and LTC-20 sends. Kept on this computer only, beside the bookmarks (browse.rs), one book per
// network, as an address is one network's: browser/<network>/contacts.json. Nothing here is on the chain, and nothing
// here spends: a send still takes its address as given, checked, and the review shows it.
//
//   contacts.json   [{ "id": "ct_…", "label": "Mum", "address": "ltc1p…", "createdAt": "…" }]

use {
  crate::{
    address::output_script,
    browse::browser_key,
    error::{Error, Result},
    ni::Ni,
    site::sha256_hex,
    store::{iso_time, read_json, write_json},
  },
  serde::{Deserialize, Serialize},
};

/// The longest label, in characters.
pub const MOST_LABEL: usize = 64;
/// The most contacts one network's book holds.
pub const MOST_CONTACTS: usize = 1_000;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Contact {
  pub id: String,
  pub label: String,
  pub address: String,
  pub created_at: String,
}

/// A change to a contact: what is None stays.
#[derive(Clone, Debug, Default)]
pub struct ContactUpdate {
  pub label: Option<String>,
  pub address: Option<String>,
}

/// A label as kept: trimmed, its runs of space one space, never empty, at most MOST_LABEL characters.
fn label_of(label: &str) -> Result<String> {
  let label = label.split_whitespace().collect::<Vec<_>>().join(" ");
  if label.is_empty() {
    return Err(Error::invalid("Give the address a label, like a name"));
  }
  if label.chars().count() > MOST_LABEL {
    return Err(Error::invalid(format!(
      "A label is at most {MOST_LABEL} characters"
    )));
  }
  Ok(label)
}

impl Ni {
  fn contacts_key(&self) -> String {
    browser_key(self.network(), "contacts.json")
  }

  /// This network's address book, by label.
  pub fn contacts(&self) -> Result<Vec<Contact>> {
    let mut book =
      read_json::<Vec<Contact>>(self.store(), &self.contacts_key())?.unwrap_or_default();
    book.sort_by_key(|contact| contact.label.to_lowercase());
    Ok(book)
  }

  /// An address checked for this network, as a send would check it.
  fn contact_address(&self, address: &str) -> Result<String> {
    let address = address.trim();
    output_script(address, self.network(), "Address")?;
    Ok(address.into())
  }

  /// Saves an address with a label. Refused: an address that isn't this network's, one the book has already (under
  /// its label), an empty label, a full book.
  pub fn add_contact(&self, label: &str, address: &str) -> Result<Contact> {
    let label = label_of(label)?;
    let address = self.contact_address(address)?;
    let _writing = self.browse.writing.lock().expect("not poisoned");
    let mut book = self.contacts()?;
    if let Some(known) = book.iter().find(|c| c.address == address) {
      return Err(Error::invalid(format!(
        "Your address book has that address already, as {}",
        known.label
      )));
    }
    if book.len() >= MOST_CONTACTS {
      return Err(Error::invalid(format!(
        "The address book holds {MOST_CONTACTS} addresses at most"
      )));
    }
    let contact = Contact {
      id: format!(
        "ct_{}",
        &sha256_hex(format!("{}{address}{}", self.now(), book.len()).as_bytes())[..12]
      ),
      label,
      address,
      created_at: iso_time(self.now()),
    };
    book.push(contact.clone());
    write_json(self.store(), &self.contacts_key(), &book)?;
    Ok(contact)
  }

  pub fn update_contact(&self, id: &str, update: ContactUpdate) -> Result<Contact> {
    let label = update.label.as_deref().map(label_of).transpose()?;
    let address = update
      .address
      .as_deref()
      .map(|address| self.contact_address(address))
      .transpose()?;
    let _writing = self.browse.writing.lock().expect("not poisoned");
    let mut book = self.contacts()?;
    if let Some(address) = &address
      && let Some(known) = book.iter().find(|c| c.address == *address && c.id != id)
    {
      return Err(Error::invalid(format!(
        "Your address book has that address already, as {}",
        known.label
      )));
    }
    let contact = book
      .iter_mut()
      .find(|c| c.id == id)
      .ok_or_else(|| Error::not_found("That address is no longer in the book"))?;
    if let Some(label) = label {
      contact.label = label;
    }
    if let Some(address) = address {
      contact.address = address;
    }
    let contact = contact.clone();
    write_json(self.store(), &self.contacts_key(), &book)?;
    Ok(contact)
  }

  pub fn remove_contact(&self, id: &str) -> Result<()> {
    let _writing = self.browse.writing.lock().expect("not poisoned");
    let mut book = self.contacts()?;
    book.retain(|c| c.id != id);
    write_json(self.store(), &self.contacts_key(), &book)
  }
}
