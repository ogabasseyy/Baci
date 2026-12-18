'use client';

import { ArrowLeft, Check, Edit2, MapPin, Plus, Trash2 } from 'lucide-react';
import type { Route } from 'next';
import Link from 'next/link';
import type { SavedAddress } from '@/contexts/customer-auth-context';

export interface AddressBookProps {
  addresses: SavedAddress[];
  backHref?: Route;
  onAdd: () => void;
  onEdit: (address: SavedAddress) => void;
  onDelete: (id: string) => void;
  onSetDefault: (id: string) => void;
}

export function OgabasseyV2AddressBook({
  addresses,
  backHref,
  onAdd,
  onEdit,
  onDelete,
  onSetDefault,
}: AddressBookProps) {
  return (
    <div className="oga-addresses">
      <header className="oga-addresses-heading">
        {backHref && (
          <Link href={backHref} className="oga-addresses-back">
            <ArrowLeft size={16} aria-hidden="true" /> Back to account
          </Link>
        )}
        <div className="oga-addresses-heading-row">
          <div>
            <h1>Saved Addresses</h1>
            <p>Manage your delivery addresses and choose a default for checkout.</p>
          </div>
          <button type="button" onClick={onAdd} className="oga-addresses-add">
            <Plus size={18} aria-hidden="true" /> Add Address
          </button>
        </div>
      </header>
      {addresses.length === 0 ? (
        <section className="oga-addresses-empty">
          <MapPin size={26} aria-hidden="true" />
          <h2>No Addresses Found</h2>
          <p>You haven't added any shipping addresses yet.</p>
        </section>
      ) : (
        <ul className="oga-addresses-grid" aria-label="Delivery addresses">
          {addresses.map((address) => (
            <li key={address.id} className="oga-address-card">
              <div className="oga-address-card-top">
                <span className="oga-address-icon">
                  <MapPin size={20} aria-hidden="true" />
                </span>
                {address.is_default && (
                  <span className="oga-address-default">
                    <Check size={14} aria-hidden="true" /> Default
                  </span>
                )}
              </div>
              <h2>{address.label || address.full_name}</h2>
              <p className="oga-address-recipient">{address.full_name}</p>
              <p>{address.address}</p>
              <p>{[address.city, address.state, address.postal_code, address.country].filter(Boolean).join(', ')}</p>
              <p className="oga-address-phone">{address.phone}</p>
              <div className="oga-address-card-actions">
                <button
                  type="button"
                  onClick={() => onEdit(address)}
                  aria-label={`Edit ${address.label || address.address} address`}
                  title={`Edit ${address.label || address.address} address`}
                >
                  <Edit2 size={15} aria-hidden="true" /> Edit
                </button>
                {!address.is_default && (
                  <>
                    <button
                      type="button"
                      onClick={() => onDelete(address.id)}
                      aria-label={`Remove ${address.label || address.address} address`}
                      title={`Remove ${address.label || address.address} address`}
                    >
                      <Trash2 size={15} aria-hidden="true" /> Remove
                    </button>
                    <button type="button" onClick={() => onSetDefault(address.id)}>
                      Set as Default
                    </button>
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
