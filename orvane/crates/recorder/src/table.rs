use std::fs::File;
use std::path::Path;
use std::sync::Arc;

use bytes::Bytes;
use parquet::basic::{Compression, Encoding, Repetition, Type as PhysicalType, ZstdLevel};
use parquet::column::reader::ColumnReader;
use parquet::data_type::Int64Type;
use parquet::file::metadata::KeyValue;
use parquet::file::properties::WriterProperties;
use parquet::file::reader::{FileReader, SerializedFileReader};
use parquet::file::statistics::Statistics;
use parquet::file::writer::SerializedFileWriter;
use parquet::schema::types::Type;

use orvane_core::Instrument;

use crate::Error;
use crate::ids::Ids;

pub type Column = Vec<i64>;
/// Note d'un fichier de transactions : leurs numéros, en suites.
pub const IDS: &str = "orvane.ids";

/// Lignes en mémoire, une colonne d'entiers par champ.
#[derive(Debug)]
pub struct Table {
    kind: &'static str,
    names: &'static [&'static str],
    columns: Vec<Column>,
    /// Numéros des transactions en mémoire ; vide pour les autres types.
    pub ids: Ids,
}

impl Table {
    pub fn new(kind: &'static str, names: &'static [&'static str]) -> Self {
        Self {
            kind,
            names,
            columns: vec![Vec::new(); names.len()],
            ids: Ids::default(),
        }
    }

    pub fn push(&mut self, row: &[i64]) {
        debug_assert_eq!(row.len(), self.columns.len());
        for (c, v) in self.columns.iter_mut().zip(row) {
            c.push(*v);
        }
    }

    pub fn rows(&self) -> usize {
        self.columns.first().map_or(0, Vec::len)
    }

    /// Les lignes ne quittent la mémoire qu'une fois le fichier complet.
    pub fn write(&mut self, dir: &Path, started: i64, i: &Instrument) -> Result<(), Error> {
        if self.rows() == 0 {
            return Ok(());
        }
        std::fs::create_dir_all(dir)?;
        let path = dir.join(format!("{}-{started:020}.parquet", self.kind));
        let partial = path.with_extension("partiel");

        let fields = self
            .names
            .iter()
            .map(|n| {
                Type::primitive_type_builder(n, PhysicalType::INT64)
                    .with_repetition(Repetition::REQUIRED)
                    .build()
                    .map(Arc::new)
            })
            .collect::<Result<_, _>>()?;
        let schema = Type::group_type_builder("orvane")
            .with_fields(fields)
            .build()?;
        // Le pas de cotation accompagne les entiers : le fichier se suffit à lui-même.
        let metadata = [
            ("orvane.version", "1".to_owned()),
            ("orvane.source", i.source.code().to_owned()),
            ("orvane.symbol", i.symbol.clone()),
            ("orvane.price_step", i.price.step_text()),
            ("orvane.qty_step", i.qty.step_text()),
            (IDS, self.ids.text()),
        ]
        .map(|(k, v)| KeyValue::new(k.to_owned(), v));
        let properties = WriterProperties::builder()
            .set_compression(Compression::ZSTD(ZstdLevel::try_new(3)?))
            .set_dictionary_enabled(false)
            .set_encoding(Encoding::DELTA_BINARY_PACKED)
            .set_key_value_metadata(Some(metadata.to_vec()))
            .build();

        let file = File::create(&partial)?;
        let mut writer = SerializedFileWriter::new(file, Arc::new(schema), Arc::new(properties))?;
        let mut group = writer.next_row_group()?;
        for values in &self.columns {
            if let Some(mut column) = group.next_column()? {
                column
                    .typed::<Int64Type>()
                    .write_batch(values, None, None)?;
                column.close()?;
            }
        }
        group.close()?;
        writer.into_inner()?.sync_all()?;
        std::fs::rename(&partial, &path)?;
        self.columns.iter_mut().for_each(Vec::clear);
        self.ids = Ids::default();
        Ok(())
    }
}

/// Note écrite dans l'en-tête d'un fichier.
pub fn note(path: &Path, name: &str) -> Result<Option<String>, Error> {
    let reader = SerializedFileReader::new(File::open(path)?)?;
    let notes = reader.metadata().file_metadata().key_value_metadata();
    let found = notes.and_then(|n| n.iter().find(|kv| kv.key == name));
    Ok(found.and_then(|kv| kv.value.clone()))
}

/// Plus grande valeur d'une colonne, d'après l'en-tête du fichier.
pub fn greatest(path: &Path, name: &str) -> Result<Option<i64>, Error> {
    let reader = SerializedFileReader::new(File::open(path)?)?;
    let groups = reader.metadata().row_groups().iter();
    let most = groups.filter_map(|g| {
        let column = g.columns().iter().find(|c| c.column_descr().name() == name);
        match column?.statistics()? {
            Statistics::Int64(s) => s.max_opt().copied(),
            _ => None,
        }
    });
    Ok(most.max())
}

pub fn read(path: &Path, names: &[&str]) -> Result<Vec<Column>, Error> {
    let reader = SerializedFileReader::new(Bytes::from(std::fs::read(path)?))?;
    let schema = reader.metadata().file_metadata().schema_descr_ptr();
    let found: Vec<_> = schema
        .columns()
        .iter()
        .map(|c| c.name().to_owned())
        .collect();
    if found != names {
        return Err(Error::Content(path.to_owned()));
    }
    let mut columns = vec![Vec::new(); names.len()];
    for g in 0..reader.num_row_groups() {
        let group = reader.get_row_group(g)?;
        let rows = usize::try_from(group.metadata().num_rows()).unwrap_or(0);
        for (c, out) in columns.iter_mut().enumerate() {
            let ColumnReader::Int64ColumnReader(mut r) = group.get_column_reader(c)? else {
                return Err(Error::Content(path.to_owned()));
            };
            let wanted = out.len() + rows;
            while out.len() < wanted {
                let (read, _, _) = r.read_records(wanted - out.len(), None, None, out)?;
                if read == 0 {
                    return Err(Error::Content(path.to_owned()));
                }
            }
        }
    }
    Ok(columns)
}
