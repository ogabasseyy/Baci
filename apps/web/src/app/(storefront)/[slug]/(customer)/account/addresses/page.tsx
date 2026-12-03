'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { OgabasseyV2AddressBook } from '@/components/storefront/ogabassey/pages/address-book';
import { Skeleton } from '@/components/ui/skeleton';
import {
  type SavedAddress,
  useCustomerAuth,
} from '@/contexts/customer-auth-context';
import { useMerchant } from '@/hooks/use-merchant-client';
import { useToast } from '@/hooks/use-toast';
import { asRoute, joinRouteBasePath } from '@/lib/routes';
import { normalizeSavedAddresses } from '@/lib/saved-addresses';
import { AddressDialog } from './address-dialog';
import './addresses-editorial.css';

const emptyAddress: Omit<SavedAddress, 'id'> = {
  label: '',
  full_name: '',
  phone: '',
  address: '',
  city: '',
  state: '',
  country: '',
  postal_code: '',
  is_default: false,
};

export default function CustomerAddressesPage() {
  const router = useRouter();
  const { toast } = useToast();
  const { merchant, loading: merchantLoading, basePath = '' } = useMerchant();
  const {
    customer,
    isAuthenticated,
    isLoading: authLoading,
    updateCustomer,
  } = useCustomerAuth();

  const [addresses, setAddresses] = useState<SavedAddress[]>(
    customer?.saved_addresses ?? []
  );
  const [editingAddress, setEditingAddress] = useState<SavedAddress | null>(
    null
  );
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [formData, setFormData] =
    useState<Omit<SavedAddress, 'id'>>(emptyAddress);
  const [prevSavedAddresses, setPrevSavedAddresses] = useState(
    customer?.saved_addresses
  );

  // Adopt refreshed customer addresses during render (react.dev: adjusting
  // state when a prop changes) instead of mirroring them via an effect.
  if (customer?.saved_addresses !== prevSavedAddresses) {
    setPrevSavedAddresses(customer?.saved_addresses);
    if (customer?.saved_addresses) {
      setAddresses(customer.saved_addresses);
    }
  }

  // Redirect to login if not authenticated
  useEffect(() => {
    if (!merchantLoading && !authLoading && !isAuthenticated) {
      const loginPath = joinRouteBasePath(basePath, '/account/login');
      const returnPath = joinRouteBasePath(basePath, '/account/addresses');
      router.push(
        asRoute(`${loginPath}?redirect=${encodeURIComponent(returnPath)}`)
      );
    }
  }, [merchantLoading, authLoading, isAuthenticated, router, basePath]);

  const handleAddNew = () => {
    setEditingAddress(null);
    setFormData({
      ...emptyAddress,
      full_name: customer
        ? `${customer.first_name || ''} ${customer.last_name || ''}`.trim()
        : '',
      phone: customer?.phone || '',
      country: merchant?.country || '',
    });
    setIsDialogOpen(true);
  };

  const handleEdit = (address: SavedAddress) => {
    setEditingAddress(address);
    setFormData({
      label: address.label,
      full_name: address.full_name,
      phone: address.phone,
      address: address.address,
      city: address.city,
      state: address.state,
      country: address.country,
      postal_code: address.postal_code || '',
      is_default: address.is_default || false,
    });
    setIsDialogOpen(true);
  };

  const handleDelete = async (addressId: string) => {
    // Confirm deletion with user before proceeding
    if (
      !window.confirm(
        'Are you sure you want to delete this address? This action cannot be undone.'
      )
    ) {
      return;
    }

    const newAddresses = normalizeSavedAddresses(
      addresses.filter((a) => a.id !== addressId)
    );
    try {
      const result = await updateCustomer({ saved_addresses: newAddresses });

      if (result.success) {
        setAddresses(newAddresses);
        toast({
          title: 'Address deleted',
          description: 'The address has been removed from your account.',
        });
      } else {
        toast({
          title: 'Error',
          description: result.error || 'Failed to delete address',
          variant: 'destructive',
        });
      }
    } catch {
      toast({
        title: 'Error',
        description: 'An unexpected error occurred. Please try again.',
        variant: 'destructive',
      });
    }
  };

  const handleSetDefault = async (addressId: string) => {
    const newAddresses = normalizeSavedAddresses(
      addresses.map((a) => ({
        ...a,
        is_default: a.id === addressId,
      }))
    );

    const result = await updateCustomer({ saved_addresses: newAddresses });

    if (result.success) {
      setAddresses(newAddresses);
      toast({
        title: 'Default address updated',
        description: 'This address will be pre-selected at checkout.',
      });
    }
  };

  const handleSave = async () => {
    setIsSaving(true);

    const fields = {
      ...formData,
      label: formData.label.trim() || formData.address,
    };
    let newAddresses: SavedAddress[];

    if (editingAddress) {
      // Update existing
      newAddresses = addresses.map((a) =>
        a.id === editingAddress.id ? { ...fields, id: editingAddress.id } : a
      );
    } else {
      // Add new
      const newAddress: SavedAddress = {
        ...fields,
        id: `addr_${Date.now()}`,
      };

      // If this is the first address, make it default
      if (addresses.length === 0) {
        newAddress.is_default = true;
      }

      newAddresses = [...addresses, newAddress];
    }

    // If new address is default, unset others
    if (formData.is_default) {
      newAddresses = newAddresses.map((a) => ({
        ...a,
        is_default:
          a.id ===
          (editingAddress?.id || newAddresses[newAddresses.length - 1].id),
      }));
    }

    const result = await updateCustomer({ saved_addresses: newAddresses });

    if (result.success) {
      setAddresses(newAddresses);
      setIsDialogOpen(false);
      toast({
        title: editingAddress ? 'Address updated' : 'Address added',
        description: editingAddress
          ? 'Your address has been updated.'
          : 'New address has been added to your account.',
      });
    } else {
      toast({
        title: 'Error',
        description: result.error || 'Failed to save address',
        variant: 'destructive',
      });
    }

    setIsSaving(false);
  };

  if (merchantLoading || authLoading) {
    return (
      <div className="min-h-screen">
        <div className="oga-addresses">
          <Skeleton className="h-8 w-48 mb-8" />
          <div className="grid gap-4 md:grid-cols-2">
            {[1, 2].map((i) => (
              <Skeleton key={i} className="h-48" />
            ))}
          </div>
        </div>
      </div>
    );
  }

  if (!isAuthenticated || !customer) {
    return null;
  }

  return (
    <>
      <OgabasseyV2AddressBook
        addresses={addresses}
        backHref={asRoute(joinRouteBasePath(basePath, '/account'))}
        onAdd={handleAddNew}
        onEdit={handleEdit}
        onDelete={handleDelete}
        onSetDefault={handleSetDefault}
      />
      <AddressDialog
        open={isDialogOpen}
        editing={Boolean(editingAddress)}
        isSaving={isSaving}
        formData={formData}
        setFormData={setFormData}
        onOpenChange={setIsDialogOpen}
        onSave={handleSave}
      />
    </>
  );
}
