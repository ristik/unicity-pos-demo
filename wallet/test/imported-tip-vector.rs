//! Link against the pinned `reth_unicity_execution` crate. Read the fixture vector from stdin.

use reth_unicity_execution::RootInputV2;
use std::io::{self, Read};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut bytes = Vec::new();
    io::stdin().read_to_end(&mut bytes)?;
    let input = RootInputV2::from_canonical_cbor(&bytes).expect("Ureth must accept the fixture");
    assert_eq!(input.canonical_cbor().expect("canonical encoding"), bytes);
    assert_eq!(input.authorized_round, input.technical.round);
    assert_eq!(input.authorized_epoch, input.technical.epoch);
    assert_ne!(input.authorized_round, input.origin.root_round);
    println!("Ureth accepted the fixture at authorized shard round {}", input.authorized_round);
    Ok(())
}
