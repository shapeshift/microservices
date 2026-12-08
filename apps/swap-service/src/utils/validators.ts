import type { ValidationOptions } from 'class-validator'
import { buildMessage, ValidateBy } from 'class-validator'

import { isValidEvmAddress } from '@shapeshiftoss/address-validation'

export function IsEvmAddress(validationOptions?: ValidationOptions): PropertyDecorator {
  return ValidateBy(
    {
      name: 'isEvmAddress',
      validator: {
        validate: (value: unknown) => typeof value === 'string' && isValidEvmAddress(value),
        defaultMessage: buildMessage(
          (eachPrefix) => `${eachPrefix}$property must be an EVM address`,
          validationOptions,
        ),
      },
    },
    validationOptions,
  )
}
