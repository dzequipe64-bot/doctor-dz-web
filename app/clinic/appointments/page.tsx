'use client';

import { useState } from 'react';
import { ClinicAppointments } from '../../components/clinic-appointments';
import { ClinicBookingRequests } from '../../components/clinic-booking-requests';

export default function ClinicAppointmentsPage() {
  const [version, setVersion] = useState(0);
  return (
    <div className="space-y-5">
      <ClinicBookingRequests onAccepted={() => setVersion((value) => value + 1)} />
      <ClinicAppointments key={version} />
    </div>
  );
}
